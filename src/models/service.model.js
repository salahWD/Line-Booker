// Services a company sells (name + price), each served in one of its lines.
import { and, eq, asc, inArray, count } from 'drizzle-orm';
import { services, lines, appointments } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';

export async function findById(id, tx) {
  return one(await exec(tx).select().from(services).where(eq(services.id, id)));
}

/** Service with its line (for booking: the line holds the free times). */
export async function findWithLine(id, tx) {
  return one(
    await exec(tx).select({ service: services, line: lines }).from(services).innerJoin(lines, eq(lines.id, services.lineId)).where(eq(services.id, id)),
  );
}

/**
 * Services of a company in display order. `bookableOnly` keeps the active ones whose line is
 * active too (what customers may book).
 */
export async function listByBusiness(businessId, { bookableOnly = false } = {}, tx) {
  const conditions = [eq(services.businessId, businessId)];
  if (bookableOnly) conditions.push(eq(services.isActive, true), eq(lines.isActive, true));
  return exec(tx)
    .select({ service: services, lineName: lines.name })
    .from(services)
    .innerJoin(lines, eq(lines.id, services.lineId))
    .where(and(...conditions))
    .orderBy(asc(services.sortOrder), asc(services.id));
}

export async function create(data, tx) {
  return insertOne(services, data, tx);
}

export async function update(id, data, tx) {
  return updateOne(services, id, data, tx);
}

export async function remove(id, tx) {
  await exec(tx).delete(services).where(eq(services.id, id));
}

/** How many appointments were booked for each of these services. */
export async function bookingCounts(serviceIds, tx) {
  if (!serviceIds.length) return {};
  const result = await exec(tx)
    .select({ serviceId: appointments.serviceId, n: count() })
    .from(appointments)
    .where(inArray(appointments.serviceId, serviceIds))
    .groupBy(appointments.serviceId);
  return Object.fromEntries(result.map((r) => [r.serviceId, Number(r.n)]));
}
