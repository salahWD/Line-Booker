// Companies (tenants). Owners register them; the platform admin approves them (no plans).
// Each company has one place of business (its `branches` row): see branch.model findForBusiness.
import { and, eq, desc, asc, isNotNull, sql } from 'drizzle-orm';
import { businesses, branches, users, businessPhotos } from './schema/index.js';
import { exec, one, insertOne, updateOne, rows, numbers } from './db-helpers.js';

/**
 * SQL condition: the business is live — approved by the platform admin and not suspended.
 * Public pages, search and bookings require it.
 */
export const liveCondition = () => and(eq(businesses.isActive, true), isNotNull(businesses.approvedAt));

/** Same rule in JavaScript, for a business row already loaded. */
export function isLive(business) {
  return Boolean(business?.isActive && business.approvedAt);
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

/** Locks the business row until the end of the transaction. */
export async function lock(id, tx) {
  return one(await exec(tx).select().from(businesses).where(eq(businesses.id, id)).for('update'));
}

export async function create(data, tx) {
  return insertOne(businesses, data, tx);
}

export async function update(id, data, tx) {
  return updateOne(businesses, id, data, tx);
}

/** Admin list with approval state, city and owner contact (waiting for approval first). */
export async function listWithStats(tx) {
  return exec(tx)
    .select({
      id: businesses.id,
      name: businesses.name,
      slug: businesses.slug,
      phone: businesses.phone,
      category: businesses.category,
      isActive: businesses.isActive,
      approvedAt: businesses.approvedAt,
      bookingsCount: businesses.bookingsCount,
      createdAt: businesses.createdAt,
      city: sql`(select ${branches.city} from ${branches} where ${branches.businessId} = ${businesses.id} order by ${branches.id} limit 1)`,
      ownerName: sql`(select ${users.name} from ${users} where ${users.businessId} = ${businesses.id} and ${users.role} = 'business_owner' order by ${users.id} limit 1)`,
      ownerEmail: sql`(select ${users.email} from ${users} where ${users.businessId} = ${businesses.id} and ${users.role} = 'business_owner' order by ${users.id} limit 1)`,
    })
    .from(businesses)
    .orderBy(sql`${businesses.approvedAt} is not null`, desc(businesses.createdAt));
}

/** Companies that registered and wait for the platform admin's approval. */
export async function countAwaitingApproval(tx) {
  const [row] = await exec(tx).select({ n: sql`count(*)`.mapWith(Number) }).from(businesses).where(and(sql`${businesses.approvedAt} is null`, eq(businesses.isActive, true)));
  return row.n;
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
 * (at most `limit` rows). Each row carries its site's city, map pin, stats and cheapest service.
 *   q          words in the name, description, city, address, a service or a department name
 *   categories category keys the words also match (e.g. "مستشفى" → hospital)
 *   category   one category key (filter)
 *   sort       popular (bookings) | rating | near (needs `near`)
 *   near       { lat, lng } of the visitor
 */
export async function searchPublic({ q = '', categories = [], category = null, city = '', ids = null, sort = 'popular', near = null, limit = 500 } = {}, tx) {
  const where = [sql`bu.is_active and bu.approved_at is not null`];
  if (q) {
    const p = likePattern(q);
    const matches = [
      sql`bu.name like ${p}`,
      sql`bu.description like ${p}`,
      sql`b.city like ${p}`,
      sql`b.address like ${p}`,
      sql`exists (select 1 from departments d where d.business_id = bu.id and d.is_active and d.name like ${p})`,
    ];
    if (categories.length) matches.push(sql`bu.category in (${sql.join(categories.map((c) => sql`${c}`), sql`, `)})`);
    where.push(sql`(${sql.join(matches, sql` or `)})`);
  }
  if (category) where.push(sql`bu.category = ${category}`);
  if (city) where.push(sql`b.city = ${city}`);
  if (ids) where.push(ids.length ? sql`bu.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})` : sql`false`);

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
      select bu.id, bu.name, bu.slug, bu.description, bu.category, bu.logo_path, bu.cover_path,
             bu.bookings_count, bu.rating_avg, bu.rating_count,
             b.id as branch_id, b.city, b.address, b.latitude, b.longitude, b.timezone,
             (select min(d.consultation_price) from departments d where d.business_id = bu.id and d.is_active) as min_price,
             (select group_concat(d.name order by d.id separator '\n') from departments d where d.business_id = bu.id and d.is_active) as department_names,
             ${distance} as distance_km
      from businesses bu
      join branches b on b.id = (select min(b2.id) from branches b2 where b2.business_id = bu.id and b2.is_active)
      where ${sql.join(where, sql` and `)}
      order by ${order}
      limit ${limit}`,
    tx,
  );
  return numbers(result, ['bookings_count', 'rating_avg', 'rating_count', 'latitude', 'longitude', 'min_price', 'distance_km']);
}

/**
 * The first free time of each company (open, not full, past its minimum notice, inside its booking
 * window), for the result cards: { [businessId]: { localDate, localTime } }.
 */
export async function nextFreeSlots(businessIds, tx) {
  if (!businessIds.length) return {};
  const result = await rows(
    sql`
      select s.business_id, s.local_date, s.local_time
      from appointment_slots s
      join (
        select s2.business_id, min(s2.starts_at) as starts_at
        from appointment_slots s2
        join departments d on d.id = s2.department_id and d.is_active
        join branches b on b.id = s2.branch_id
        where s2.business_id in (${sql.join(businessIds.map((id) => sql`${id}`), sql`, `)})
          and s2.is_open and s2.reserved_count < s2.capacity
          and s2.starts_at >= utc_timestamp(3) + interval b.min_notice_minutes minute
          and s2.starts_at < utc_timestamp(3) + interval (least(b.booking_window_days, 60) + 1) day
        group by s2.business_id
      ) first on first.business_id = s.business_id and first.starts_at = s.starts_at
      join departments d on d.id = s.department_id and d.is_active
      where s.is_open and s.reserved_count < s.capacity`,
    tx,
  );
  return Object.fromEntries(result.map((r) => [r.business_id, { localDate: String(r.local_date).slice(0, 10), localTime: String(r.local_time).slice(0, 5) }]));
}

/** Cities that have live companies, with how many (the home page's city filter). */
export async function liveCities(tx) {
  const result = await rows(
    sql`
      select b.city, count(distinct bu.id) as n
      from businesses bu
      join branches b on b.id = (select min(b2.id) from branches b2 where b2.business_id = bu.id and b2.is_active)
      where bu.is_active and bu.approved_at is not null and b.city <> ''
      group by b.city
      order by n desc, b.city`,
    tx,
  );
  return result.map((r) => ({ city: r.city, count: Number(r.n) }));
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
 * Recomputes bookings (appointments that were confirmed) and the rating of one company, or of
 * all of them. Run by the job runner and after each new review.
 */
export async function refreshStats(businessId = null, tx) {
  const only = businessId ? sql`where bu.id = ${businessId}` : sql``;
  await rows(
    sql`
      update businesses bu set
        bookings_count =
          (select count(*) from appointments a where a.business_id = bu.id and a.status in ('confirmed', 'completed', 'no_show')),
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
