// A company's place of business (one `branches` row per company: its address, map pin, time
// zone and booking rules) with its opening hours and holidays.
import { and, eq, asc, desc, gte, inArray, sql } from 'drizzle-orm';
import { branches, businesses, branchHours, branchHolidays } from './schema/index.js';
import { exec, one, insertOne, updateOne, affected } from './db-helpers.js';
import { liveCondition } from './business.model.js';

export async function findById(id, tx) {
  return one(await exec(tx).select().from(branches).where(eq(branches.id, id)));
}

/** Public lookup: only active branches of live businesses (active + approved, unexpired plan). */
export async function findPublicBySlug(slug, tx) {
  return one(
    await exec(tx)
      .select({ branch: branches, businessName: businesses.name, business: businesses })
      .from(branches)
      .innerJoin(businesses, eq(businesses.id, branches.businessId))
      .where(and(eq(branches.slug, slug), eq(branches.isActive, true), liveCondition())),
  );
}

/** A live company and its (active) site, by the company's link name: site.com/<slug>. */
export async function findLiveSite(companySlug, tx) {
  return one(
    await exec(tx)
      .select({ business: businesses, branch: branches })
      .from(businesses)
      .innerJoin(
        branches,
        eq(branches.id, sql`(select min(b2.id) from branches b2 where b2.business_id = ${businesses.id} and b2.is_active)`),
      )
      .where(and(eq(businesses.slug, companySlug), liveCondition())),
  );
}

/**
 * The company's place of business. Every company has exactly one (created with it); older data
 * may hold more, in which case the first active one is the company's site.
 */
export async function findForBusiness(businessId, tx) {
  return one(
    await exec(tx)
      .select()
      .from(branches)
      .where(eq(branches.businessId, businessId))
      .orderBy(desc(branches.isActive), asc(branches.id))
      .limit(1),
  );
}

/** Weekly hours of several branches at once: branchId → rows. */
export async function hoursByBranch(branchIds, tx) {
  if (!branchIds.length) return {};
  const rows = await exec(tx)
    .select()
    .from(branchHours)
    .where(inArray(branchHours.branchId, branchIds))
    .orderBy(asc(branchHours.weekday), asc(branchHours.openTime));
  const map = {};
  for (const row of rows) (map[row.branchId] ??= []).push(row);
  return map;
}

export async function findBySlug(slug, tx) {
  return one(await exec(tx).select().from(branches).where(eq(branches.slug, slug)));
}

export async function findByDisplayToken(token, tx) {
  return one(await exec(tx).select().from(branches).where(eq(branches.displayToken, token)));
}

export async function listByBusiness(businessId, tx) {
  return exec(tx).select().from(branches).where(eq(branches.businessId, businessId)).orderBy(asc(branches.name));
}

export async function listByIds(ids, tx) {
  if (!ids.length) return [];
  return exec(tx).select().from(branches).where(inArray(branches.id, ids)).orderBy(asc(branches.name));
}

export async function listAll(tx) {
  return exec(tx).select().from(branches).orderBy(asc(branches.name));
}

export async function create(data, tx) {
  return insertOne(branches, data, tx);
}

export async function update(id, data, tx) {
  return updateOne(branches, id, data, tx);
}

export async function count(tx) {
  const [row] = await exec(tx).select({ n: sql`count(*)`.mapWith(Number) }).from(branches);
  return row.n;
}

// ── Opening hours ──────────────────────────────────────────────

export async function listHours(branchId, tx) {
  return exec(tx)
    .select()
    .from(branchHours)
    .where(eq(branchHours.branchId, branchId))
    .orderBy(asc(branchHours.weekday), asc(branchHours.openTime));
}

export async function replaceHours(branchId, rows, tx) {
  await exec(tx).delete(branchHours).where(eq(branchHours.branchId, branchId));
  if (rows.length) await exec(tx).insert(branchHours).values(rows.map((r) => ({ ...r, branchId })));
}

// ── Holidays ───────────────────────────────────────────────────

export async function listHolidays(branchId, fromDate, tx) {
  return exec(tx)
    .select()
    .from(branchHolidays)
    .where(and(eq(branchHolidays.branchId, branchId), gte(branchHolidays.date, fromDate)))
    .orderBy(asc(branchHolidays.date));
}

export async function holidayDates(branchId, fromDate, toDate, tx) {
  const rows = await exec(tx)
    .select({ date: branchHolidays.date })
    .from(branchHolidays)
    .where(and(eq(branchHolidays.branchId, branchId), sql`${branchHolidays.date} between ${fromDate} and ${toDate}`));
  return new Set(rows.map((r) => r.date));
}

export async function addHoliday(branchId, date, reason, tx) {
  await exec(tx).insert(branchHolidays).ignore().values({ branchId, date, reason });
}

export async function removeHoliday(branchId, holidayId, tx) {
  await exec(tx).delete(branchHolidays).where(and(eq(branchHolidays.id, holidayId), eq(branchHolidays.branchId, branchId)));
}
