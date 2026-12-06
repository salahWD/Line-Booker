// Companies (tenants). Owners register them; the platform admin approves their plan.
// Each company has one place of business (its `branches` row): see branch.model findForBusiness.
import { and, eq, desc, asc, or, isNull, isNotNull, gt, sql } from 'drizzle-orm';
import { businesses, branches, users, plans, businessPhotos } from './schema/index.js';
import { exec, one, insertOne, updateOne, rows, numbers } from './db-helpers.js';

/**
 * SQL condition: the business is live — not suspended, with an approved plan that has not
 * expired. Public pages, bookings and "take a number" all require it.
 */
export const liveCondition = () =>
  and(
    eq(businesses.isActive, true),
    isNotNull(businesses.planId),
    or(isNull(businesses.planExpiresAt), gt(businesses.planExpiresAt, sql`now(3)`)),
  );

/** Same rule in JavaScript, for a business row already loaded. */
export function isLive(business, now = new Date()) {
  if (!business?.isActive || !business.planId) return false;
  return !business.planExpiresAt || new Date(business.planExpiresAt) > now;
}

export async function findById(id, tx) {
  return one(await exec(tx).select().from(businesses).where(eq(businesses.id, id)));
}

export async function findBySlug(slug, tx) {
  return one(await exec(tx).select().from(businesses).where(eq(businesses.slug, slug)));
}

export async function findLiveBySlug(slug, tx) {
  return one(await exec(tx).select().from(businesses).where(and(eq(businesses.slug, slug), liveCondition())));
}

/** Locks the business row until the end of the transaction (plan approval). */
export async function lock(id, tx) {
  return one(await exec(tx).select().from(businesses).where(eq(businesses.id, id)).for('update'));
}

export async function create(data, tx) {
  return insertOne(businesses, data, tx);
}

export async function update(id, data, tx) {
  return updateOne(businesses, id, data, tx);
}

/** Admin list with plan, city and owner contact. */
export async function listWithStats(tx) {
  return exec(tx)
    .select({
      id: businesses.id,
      name: businesses.name,
      slug: businesses.slug,
      phone: businesses.phone,
      category: businesses.category,
      isActive: businesses.isActive,
      planId: businesses.planId,
      planName: plans.name,
      planExpiresAt: businesses.planExpiresAt,
      bookingsCount: businesses.bookingsCount,
      createdAt: businesses.createdAt,
      city: sql`(select ${branches.city} from ${branches} where ${branches.businessId} = ${businesses.id} order by ${branches.id} limit 1)`,
      ownerName: sql`(select ${users.name} from ${users} where ${users.businessId} = ${businesses.id} and ${users.role} = 'business_owner' order by ${users.id} limit 1)`,
      ownerEmail: sql`(select ${users.email} from ${users} where ${users.businessId} = ${businesses.id} and ${users.role} = 'business_owner' order by ${users.id} limit 1)`,
    })
    .from(businesses)
    .leftJoin(plans, eq(plans.id, businesses.planId))
    .orderBy(desc(businesses.createdAt));
}

export async function count(tx) {
  const [row] = await exec(tx).select({ n: sql`count(*)`.mapWith(Number) }).from(businesses);
  return row.n;
}

// ── Search (the home page) ──────────────────────────────────────

// Bayesian rating: a company with two 5-star reviews does not outrank one with eighty 4.8s.
// Unrated companies sit at the prior (3.5) and, in the "top rated" sort, after every rated one.
const RATING_PRIOR = 3.5;
const RATING_WEIGHT = 5;
const ratingScore = sql.raw(
  `((coalesce(bu.rating_avg, 0) * bu.rating_count + ${RATING_PRIOR * RATING_WEIGHT}) / (bu.rating_count + ${RATING_WEIGHT}))`,
);
const KM_PER_DEGREE = 111.32;

const likePattern = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Live companies matching the search, best first. One query for the list and the map
 * (at most `limit` rows). Each row carries its site's city, map pin, stats, cheapest service
 * and how many people are waiting right now.
 *   q          words in the name, description, city, address, a service or a line name
 *   categories category keys the words also match (e.g. "مستشفى" → hospital)
 *   category   one category key (filter)
 *   sort       popular (bookings) | rating | near (needs `near`)
 *   near       { lat, lng } of the visitor
 */
export async function searchPublic({ q = '', categories = [], category = null, sort = 'popular', near = null, limit = 500 } = {}, tx) {
  const where = [sql`bu.is_active and bu.plan_id is not null and (bu.plan_expires_at is null or bu.plan_expires_at > now(3))`];
  if (q) {
    const p = likePattern(q);
    const matches = [
      sql`bu.name like ${p}`,
      sql`bu.description like ${p}`,
      sql`b.city like ${p}`,
      sql`b.address like ${p}`,
      sql`exists (select 1 from services sv where sv.business_id = bu.id and sv.is_active and sv.name like ${p})`,
      sql`exists (select 1 from \`lines\` ln where ln.business_id = bu.id and ln.is_active and ln.name like ${p})`,
    ];
    if (categories.length) matches.push(sql`bu.category in (${sql.join(categories.map((c) => sql`${c}`), sql`, `)})`);
    where.push(sql`(${sql.join(matches, sql` or `)})`);
  }
  if (category) where.push(sql`bu.category = ${category}`);

  const distance = near
    ? sql`sqrt(pow(b.latitude - ${near.lat}, 2) + pow((b.longitude - ${near.lng}) * cos(radians(${near.lat})), 2)) * ${KM_PER_DEGREE}`
    : sql`null`;
  const order = {
    popular: sql`bu.bookings_count desc, ${ratingScore} desc, bu.name`,
    rating: sql`(bu.rating_count > 0) desc, ${ratingScore} desc, bu.rating_count desc, bu.name`,
    near: sql`(b.latitude is null) asc, distance_km asc, bu.name`,
  }[near || sort !== 'near' ? sort : 'popular'] ?? sql`bu.bookings_count desc, bu.name`;

  const result = await rows(
    sql`
      select bu.id, bu.name, bu.slug, bu.description, bu.category, bu.logo_path,
             bu.bookings_count, bu.rating_avg, bu.rating_count,
             b.id as branch_id, b.city, b.address, b.latitude, b.longitude, b.timezone,
             (select min(sv.price) from services sv join \`lines\` l on l.id = sv.line_id
               where sv.business_id = bu.id and sv.is_active and l.is_active) as min_price,
             (select count(*) from queue_tickets qt where qt.business_id = bu.id and qt.status = 'waiting') as waiting,
             ${distance} as distance_km
      from businesses bu
      join branches b on b.id = (select min(b2.id) from branches b2 where b2.business_id = bu.id and b2.is_active)
      where ${sql.join(where, sql` and `)}
      order by ${order}
      limit ${limit}`,
    tx,
  );
  return numbers(result, ['bookings_count', 'rating_avg', 'rating_count', 'latitude', 'longitude', 'min_price', 'waiting', 'distance_km']);
}

/** Companies per category among the live ones (category chips show only categories that exist). */
export async function liveCategoryCounts(tx) {
  const result = await exec(tx)
    .select({ category: businesses.category, n: sql`count(*)`.mapWith(Number) })
    .from(businesses)
    .where(and(liveCondition(), isNotNull(businesses.category)))
    .groupBy(businesses.category);
  return Object.fromEntries(result.map((r) => [r.category, Number(r.n)]));
}

// ── Ranking numbers ─────────────────────────────────────────────

/**
 * Recomputes bookings (appointments that were confirmed + numbers that were served) and the
 * rating of one company, or of all of them. Run by the job runner and after each new review.
 */
export async function refreshStats(businessId = null, tx) {
  const only = businessId ? sql`where bu.id = ${businessId}` : sql``;
  await rows(
    sql`
      update businesses bu set
        bookings_count =
          (select count(*) from appointments a where a.business_id = bu.id and a.status in ('confirmed', 'checked_in', 'completed', 'no_show'))
          + (select count(*) from queue_tickets q where q.business_id = bu.id and q.status in ('called', 'completed')),
        rating_avg = (select round(avg(r.rating), 2) from reviews r where r.business_id = bu.id),
        rating_count = (select count(*) from reviews r where r.business_id = bu.id)
      ${only}`,
    tx,
  );
}

// ── Profile photos ──────────────────────────────────────────────

export async function listPhotos(businessId, tx) {
  return exec(tx)
    .select()
    .from(businessPhotos)
    .where(eq(businessPhotos.businessId, businessId))
    .orderBy(asc(businessPhotos.sortOrder), desc(businessPhotos.id));
}

export async function countPhotos(businessId, tx) {
  const [row] = await exec(tx).select({ n: sql`count(*)`.mapWith(Number) }).from(businessPhotos).where(eq(businessPhotos.businessId, businessId));
  return Number(row.n);
}

export async function addPhotos(businessId, fileNames, tx) {
  if (fileNames.length) await exec(tx).insert(businessPhotos).values(fileNames.map((path) => ({ businessId, path })));
}

/** Deletes one photo of this business and returns it (null when it is not theirs). */
export async function removePhoto(businessId, photoId, tx) {
  const photo = one(
    await exec(tx).select().from(businessPhotos).where(and(eq(businessPhotos.id, photoId), eq(businessPhotos.businessId, businessId))),
  );
  if (photo) await exec(tx).delete(businessPhotos).where(eq(businessPhotos.id, photo.id));
  return photo;
}
