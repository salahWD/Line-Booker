// Payment submissions ("I transferred the money") reviewed by the platform admin.
import { and, eq, desc, asc, inArray, sql } from 'drizzle-orm';
import { paymentSubmissions, appointments, users, branches, businesses, departments } from './schema/index.js';
import { exec, one, insertOne, updateOne, affected } from './db-helpers.js';

export async function create(data, tx) {
  return insertOne(paymentSubmissions, data, tx);
}

export async function findById(id, tx) {
  return one(await exec(tx).select().from(paymentSubmissions).where(eq(paymentSubmissions.id, id)));
}

export async function listForAppointment(appointmentId, tx) {
  return exec(tx)
    .select({ submission: paymentSubmissions, reviewerName: users.name })
    .from(paymentSubmissions)
    .leftJoin(users, eq(users.id, paymentSubmissions.reviewedById))
    .where(eq(paymentSubmissions.appointmentId, appointmentId))
    .orderBy(desc(paymentSubmissions.createdAt));
}

/** Admin queue (pending first, oldest first) or history. */
export async function listForAdmin({ statuses, limit = 100 }, tx) {
  return exec(tx)
    .select({
      submission: paymentSubmissions,
      reference: appointments.reference,
      appointmentStatus: appointments.status,
      amountDue: appointments.amountDue,
      currency: appointments.currency,
      serviceName: appointments.serviceName,
      servicePrice: appointments.servicePrice,
      platformFee: appointments.platformFee,
      startsAt: appointments.startsAt,
      customerName: users.name,
      customerPhone: users.phone,
      branchName: branches.name,
      timezone: branches.timezone,
      businessName: businesses.name,
      departmentName: departments.name,
      localDate: appointments.localDate,
      localTime: appointments.localTime,
    })
    .from(paymentSubmissions)
    .innerJoin(appointments, eq(appointments.id, paymentSubmissions.appointmentId))
    .innerJoin(users, eq(users.id, paymentSubmissions.customerId))
    .innerJoin(branches, eq(branches.id, appointments.branchId))
    .innerJoin(businesses, eq(businesses.id, appointments.businessId))
    .innerJoin(departments, eq(departments.id, appointments.departmentId))
    .where(inArray(paymentSubmissions.status, statuses))
    .orderBy(statuses.includes('pending') ? asc(paymentSubmissions.createdAt) : desc(paymentSubmissions.createdAt))
    .limit(limit);
}

/** Status change guarded by the current status (another admin may have decided already). */
export async function transition(id, fromStatus, data, tx) {
  return updateOne(paymentSubmissions, id, data, tx, eq(paymentSubmissions.status, fromStatus));
}

/**
 * Is this Whish transaction number already used by another payment that was not rejected?
 * (bookings and plan requests are paid into the same platform account). Case and spaces ignored.
 */
export async function refInUse(transactionRef, tx) {
  const ref = String(transactionRef).trim().toLowerCase();
  const [row] = await exec(tx).execute(sql`
    select exists(select 1 from payment_submissions where lower(trim(transaction_ref)) = ${ref} and status <> 'rejected')
        or exists(select 1 from plan_requests where lower(trim(transaction_ref)) = ${ref} and status <> 'rejected') as used`);
  return Number(row[0]?.used) === 1;
}

export async function countPending(tx) {
  const [row] = await exec(tx)
    .select({ n: sql`count(*)`.mapWith(Number) })
    .from(paymentSubmissions)
    .where(eq(paymentSubmissions.status, 'pending'));
  return row.n;
}
