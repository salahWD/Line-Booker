// Subscription plans and the businesses' requests for them.
import { and, eq, asc, desc, inArray, sql } from 'drizzle-orm';
import { plans, planRequests, businesses, users } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';

// ── Plans ────────────────────────────────────────────────────────

export async function list({ activeOnly = false } = {}, tx) {
  const query = exec(tx).select().from(plans);
  if (activeOnly) query.where(eq(plans.isActive, true));
  return query.orderBy(asc(plans.sortOrder), asc(plans.price), asc(plans.id));
}

export async function findById(id, tx) {
  return one(await exec(tx).select().from(plans).where(eq(plans.id, id)));
}

export async function create(data, tx) {
  return insertOne(plans, data, tx);
}

export async function update(id, data, tx) {
  return updateOne(plans, id, data, tx);
}

// ── Requests ─────────────────────────────────────────────────────

export async function createRequest(data, tx) {
  return insertOne(planRequests, data, tx);
}

export async function findRequest(id, tx) {
  return one(await exec(tx).select().from(planRequests).where(eq(planRequests.id, id)));
}

/** Request + plan, locked for the rest of the transaction (admin review). */
export async function lockRequest(id, tx) {
  return one(await exec(tx).select().from(planRequests).where(eq(planRequests.id, id)).for('update'));
}

/** Guarded status change: returns null when the request is no longer in `from`. */
export async function transitionRequest(id, from, data, tx) {
  return updateOne(planRequests, id, data, tx, inArray(planRequests.status, from));
}

export async function pendingForBusiness(businessId, tx) {
  return one(
    await exec(tx)
      .select({ request: planRequests, plan: plans })
      .from(planRequests)
      .innerJoin(plans, eq(plans.id, planRequests.planId))
      .where(and(eq(planRequests.businessId, businessId), eq(planRequests.status, 'pending'))),
  );
}

export async function listForBusiness(businessId, limit = 10, tx) {
  return exec(tx)
    .select({ request: planRequests, plan: plans })
    .from(planRequests)
    .innerJoin(plans, eq(plans.id, planRequests.planId))
    .where(eq(planRequests.businessId, businessId))
    .orderBy(desc(planRequests.createdAt))
    .limit(limit);
}

/** Admin queue: pending requests first (oldest first), then the latest decisions. */
export async function listForAdmin({ status }, limit = 100, tx) {
  const query = exec(tx)
    .select({
      request: planRequests,
      plan: plans,
      businessName: businesses.name,
      businessSlug: businesses.slug,
      ownerName: users.name,
      ownerEmail: users.email,
      ownerPhone: users.phone,
    })
    .from(planRequests)
    .innerJoin(plans, eq(plans.id, planRequests.planId))
    .innerJoin(businesses, eq(businesses.id, planRequests.businessId))
    .innerJoin(users, eq(users.id, planRequests.requestedById));
  if (status === 'pending') {
    return query.where(eq(planRequests.status, 'pending')).orderBy(asc(planRequests.createdAt)).limit(limit);
  }
  return query
    .where(inArray(planRequests.status, ['approved', 'rejected']))
    .orderBy(desc(planRequests.reviewedAt))
    .limit(limit);
}

export async function countPending(tx) {
  const [row] = await exec(tx).select({ n: sql`count(*)`.mapWith(Number) }).from(planRequests).where(eq(planRequests.status, 'pending'));
  return row.n;
}
