// Services a company sells (name + price), each in one of its departments.
import { and, eq, asc, inArray, count } from 'drizzle-orm';
import { services, departments, appointments } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';

export async function findById(id, tx) {
  return one(await exec(tx).select().from(services).where(eq(services.id, id)));
}

/**
 * Services of a company in display order, with their department. `bookableOnly` keeps the
 * active ones whose department is active too; `kind` keeps consultations (what customers book
 * themselves) or procedures (offered by the doctor after a visit).
 */
export async function listByBusiness(businessId, { bookableOnly = false, kind = null } = {}, tx) {
  const conditions = [eq(services.businessId, businessId)];
  if (bookableOnly) conditions.push(eq(services.isActive, true), eq(departments.isActive, true));
  if (kind) conditions.push(eq(services.kind, kind));
  return exec(tx)
    .select({ service: services, departmentName: departments.name, departmentSort: departments.sortOrder })
    .from(services)
    .innerJoin(departments, eq(departments.id, services.departmentId))
    .where(and(...conditions))
    .orderBy(asc(departments.sortOrder), asc(departments.id), asc(services.sortOrder), asc(services.id));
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
