// Requests to cancel or move a confirmed booking, decided by the company (change_requests).
import { and, eq, desc, asc, inArray, lte, sql } from 'drizzle-orm';
import { changeRequests, appointments, appointmentSlots, users, departments, branches } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';

export async function create(data, tx) {
  return insertOne(changeRequests, data, tx);
}

export async function findById(id, tx) {
  return one(await exec(tx).select().from(changeRequests).where(eq(changeRequests.id, id)));
}

export async function findByIdForUpdate(id, tx) {
  return one(await tx.select().from(changeRequests).where(eq(changeRequests.id, id)).for('update'));
}

/** Pending → another status; null when it was decided already. */
export async function close(id, data, tx) {
  return updateOne(changeRequests, id, data, tx, eq(changeRequests.status, 'pending'));
}

const withSlot = {
  request: changeRequests,
  newStartsAt: appointmentSlots.startsAt,
  newLocalDate: appointmentSlots.localDate,
  newLocalTime: appointmentSlots.localTime,
};

/** Requests of one booking, newest first, with the new time asked for. */
export async function listForAppointment(appointmentId, tx) {
  return exec(tx)
    .select(withSlot)
    .from(changeRequests)
    .leftJoin(appointmentSlots, eq(appointmentSlots.id, changeRequests.newSlotId))
    .where(eq(changeRequests.appointmentId, appointmentId))
    .orderBy(desc(changeRequests.createdAt));
}

/** The company's pending requests, oldest first, with the booking and the patient. */
export async function listPending({ businessId }, tx) {
  return exec(tx)
    .select({
      ...withSlot,
      appointment: appointments,
      customerName: users.name,
      customerPhone: users.phone,
      departmentName: departments.name,
      timezone: branches.timezone,
    })
    .from(changeRequests)
    .innerJoin(appointments, eq(appointments.id, changeRequests.appointmentId))
    .innerJoin(users, eq(users.id, changeRequests.customerId))
    .innerJoin(departments, eq(departments.id, appointments.departmentId))
    .innerJoin(branches, eq(branches.id, appointments.branchId))
    .leftJoin(appointmentSlots, eq(appointmentSlots.id, changeRequests.newSlotId))
    .where(and(eq(changeRequests.status, 'pending'), businessId ? eq(changeRequests.businessId, businessId) : undefined))
    .orderBy(asc(changeRequests.createdAt))
    .limit(200);
}

export async function countPending(businessId, tx) {
  const [row] = await exec(tx)
    .select({ n: sql`count(*)`.mapWith(Number) })
    .from(changeRequests)
    .where(and(eq(changeRequests.status, 'pending'), eq(changeRequests.businessId, businessId)));
  return row.n;
}

/** Pending requests of these bookings (to close them when the booking is cancelled). */
export async function pendingFor(appointmentIds, tx) {
  if (!appointmentIds.length) return [];
  return exec(tx)
    .select()
    .from(changeRequests)
    .where(and(eq(changeRequests.status, 'pending'), inArray(changeRequests.appointmentId, appointmentIds)));
}

/** Pending requests that can no longer be decided: the booking has started or is no longer confirmed. */
export async function listStale(limit, tx) {
  return exec(tx)
    .select({ id: changeRequests.id })
    .from(changeRequests)
    .innerJoin(appointments, eq(appointments.id, changeRequests.appointmentId))
    .where(
      and(
        eq(changeRequests.status, 'pending'),
        sql`(${lte(appointments.startsAt, new Date())} or ${appointments.status} <> 'confirmed')`,
      ),
    )
    .limit(limit);
}
