// Businesses (tenants). Owners register them; the platform admin approves their plan.
import { and, eq, desc, asc, or, like, isNull, isNotNull, gt, sql } from 'drizzle-orm';
import { businesses, branches, users, plans } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';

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

/** Locks the business row until the end of the transaction (plan approval, branch limit). */
export async function lock(id, tx) {
  return one(await exec(tx).select().from(businesses).where(eq(businesses.id, id)).for('update'));
}

export async function create(data, tx) {
  return insertOne(businesses, data, tx);
}

export async function update(id, data, tx) {
  return updateOne(businesses, id, data, tx);
}

/** Admin list with plan, branch count and owner contact. */
export async function listWithStats(tx) {
  return exec(tx)
    .select({
      id: businesses.id,
      name: businesses.name,
      slug: businesses.slug,
      phone: businesses.phone,
      isActive: businesses.isActive,
      planId: businesses.planId,
      planName: plans.name,
      maxBranches: businesses.maxBranches,
      planExpiresAt: businesses.planExpiresAt,
      createdAt: businesses.createdAt,
      branchCount: sql`(select count(*) from ${branches} where ${branches.businessId} = ${businesses.id})`.mapWith(Number),
      ownerName: sql`(select ${users.name} from ${users} where ${users.businessId} = ${businesses.id} and ${users.role} = 'business_owner' order by ${users.id} limit 1)`,
      ownerEmail: sql`(select ${users.email} from ${users} where ${users.businessId} = ${businesses.id} and ${users.role} = 'business_owner' order by ${users.id} limit 1)`,
    })
    .from(businesses)
    .leftJoin(plans, eq(plans.id, businesses.planId))
    .orderBy(desc(businesses.createdAt));
}

/** Landing-page search: live businesses whose name, branch name or city matches. */
export async function searchLive(search, tx) {
  const pattern = `%${search}%`;
  const matchingBranch = sql`exists (select 1 from ${branches} where ${branches.businessId} = ${businesses.id}
    and ${branches.isActive} and (${branches.name} like ${pattern} or ${branches.city} like ${pattern}))`;
  return exec(tx)
    .select({
      id: businesses.id,
      name: businesses.name,
      slug: businesses.slug,
      description: businesses.description,
      cities: sql`(select group_concat(distinct ${branches.city} order by ${branches.city} separator '، ')
        from ${branches} where ${branches.businessId} = ${businesses.id} and ${branches.isActive})`,
      branchCount: sql`(select count(*) from ${branches} where ${branches.businessId} = ${businesses.id} and ${branches.isActive})`.mapWith(Number),
    })
    .from(businesses)
    .where(and(liveCondition(), or(like(businesses.name, pattern), matchingBranch)))
    .orderBy(asc(businesses.name))
    .limit(30);
}

export async function count(tx) {
  const [row] = await exec(tx).select({ n: sql`count(*)`.mapWith(Number) }).from(businesses);
  return row.n;
}
