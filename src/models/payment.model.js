// Online payment attempts through the gateway (Whish Pay): one row per try.
import { and, eq, desc, inArray, lt, gte, isNull, or, sql } from 'drizzle-orm';
import { payments, appointments, users, businesses, departments } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';

export async function create(data, tx) {
  return insertOne(payments, data, tx);
}

export async function findById(id, tx) {
  return one(await exec(tx).select().from(payments).where(eq(payments.id, id)));
}

export async function findByExternalId(externalId, tx) {
  const n = Number(externalId);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return one(await exec(tx).select().from(payments).where(eq(payments.externalId, n)));
}

export async function update(id, data, tx) {
  return updateOne(payments, id, data, tx);
}

/** pending → success/failed, once (a callback, the return page and the job may race). */
export async function resolve(id, status, data, tx) {
  return updateOne(payments, id, { ...data, status, resolvedAt: new Date() }, tx, eq(payments.status, 'pending'));
}

export async function listForAppointment(appointmentId, tx) {
  return exec(tx).select().from(payments).where(eq(payments.appointmentId, appointmentId)).orderBy(desc(payments.createdAt));
}

/** The latest attempt still waiting for Whish's answer, if any. */
export async function latestPending(appointmentId, tx) {
  return one(
    await exec(tx)
      .select()
      .from(payments)
      .where(and(eq(payments.appointmentId, appointmentId), eq(payments.status, 'pending')))
      .orderBy(desc(payments.createdAt))
      .limit(1),
  );
}

/** Job sweep: pending attempts older than `olderThan`, not asked about for `everyMs` (oldest first). */
export async function dueForCheck({ olderThan, everyMs, limit }, tx) {
  const checkedBefore = new Date(Date.now() - everyMs);
  return exec(tx)
    .select()
    .from(payments)
    .where(and(eq(payments.status, 'pending'), lt(payments.createdAt, olderThan), or(isNull(payments.checkedAt), lt(payments.checkedAt, checkedBefore))))
    .orderBy(payments.createdAt)
    .limit(limit);
}

/** Admin: recent online payments with their booking (newest first). */
export async function listForAdmin({ statuses, since, limit = 200 }, tx) {
  const where = [inArray(payments.status, statuses)];
  if (since) where.push(gte(payments.createdAt, since));
  return exec(tx)
    .select({
      payment: payments,
      reference: appointments.reference,
      appointmentStatus: appointments.status,
      paymentStatus: appointments.paymentStatus,
      serviceName: appointments.serviceName,
      customerName: users.name,
      customerPhone: users.phone,
      businessName: businesses.name,
      departmentName: departments.name,
    })
    .from(payments)
    .innerJoin(appointments, eq(appointments.id, payments.appointmentId))
    .innerJoin(users, eq(users.id, payments.customerId))
    .innerJoin(businesses, eq(businesses.id, appointments.businessId))
    .innerJoin(departments, eq(departments.id, appointments.departmentId))
    .where(and(...where))
    .orderBy(desc(payments.createdAt))
    .limit(limit);
}

/** Successful online payments since a time (admin overview). */
export async function countSuccessSince(since, tx) {
  const [row] = await exec(tx)
    .select({ n: sql`count(*)`.mapWith(Number) })
    .from(payments)
    .where(and(eq(payments.status, 'success'), gte(payments.resolvedAt, since)));
  return row.n;
}

/** Paid twice (a second Whish payment for a booking already paid): the admin refunds it. */
export async function countDuplicates(tx) {
  const [row] = await exec(tx)
    .select({ n: sql`count(*)`.mapWith(Number) })
    .from(payments)
    .where(and(eq(payments.status, 'success'), eq(payments.note, 'duplicate')));
  return row.n;
}
