// Departments of a company (e.g. "عيادة الأطفال"): each owns a calendar of free times.
import { and, eq, asc, sql } from 'drizzle-orm';
import { departments, branches, businesses, services } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';
import { liveCondition } from './business.model.js';

export async function findById(id, tx) {
  return one(await exec(tx).select().from(departments).where(eq(departments.id, id)));
}

/** Department together with its company place (time zone, booking rules) and company. */
export async function findWithBranch(id, tx) {
  return one(
    await exec(tx)
      .select({
        department: departments,
        branch: branches,
        businessName: businesses.name,
        businessSlug: businesses.slug,
        // live = active business with an approved plan that has not expired (customers need it)
        businessLive: sql`(${liveCondition()})`.mapWith((v) => Number(v) === 1),
      })
      .from(departments)
      .innerJoin(branches, eq(branches.id, departments.branchId))
      .innerJoin(businesses, eq(businesses.id, departments.businessId))
      .where(eq(departments.id, id)),
  );
}

export async function listByBusiness(businessId, { activeOnly = false } = {}, tx) {
  const conditions = [eq(departments.businessId, businessId)];
  if (activeOnly) conditions.push(eq(departments.isActive, true));
  return exec(tx)
    .select()
    .from(departments)
    .where(and(...conditions))
    .orderBy(asc(departments.sortOrder), asc(departments.id));
}

/** The owner's list: each department with how many services and upcoming free places it has. */
export async function listWithCounts(businessId, tx) {
  return exec(tx)
    .select({
      department: departments,
      services: sql`(select count(*) from ${services} s where s.department_id = ${departments.id} and s.is_active)`.mapWith(Number),
      freeAhead: sql`(select coalesce(sum(sl.capacity - sl.reserved_count), 0) from appointment_slots sl
        where sl.department_id = ${departments.id} and sl.is_open and sl.reserved_count < sl.capacity and sl.starts_at > now(3))`.mapWith(Number),
    })
    .from(departments)
    .where(eq(departments.businessId, businessId))
    .orderBy(asc(departments.sortOrder), asc(departments.id));
}

export async function create(data, tx) {
  return insertOne(departments, data, tx);
}

export async function update(id, data, tx) {
  return updateOne(departments, id, data, tx);
}
