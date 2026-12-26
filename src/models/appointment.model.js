// Appointments and their event history.
import { and, eq, inArray, desc, asc, or, like, sql, lte, lt } from 'drizzle-orm';
import { appointments, appointmentEvents, users, departments, branches, businesses } from './schema/index.js';
import { exec, one, insertOne, updateOne, affected } from './db-helpers.js';

export async function create(data, tx) {
  return insertOne(appointments, data, tx);
}

export async function findById(id, tx) {
  return one(await exec(tx).select().from(appointments).where(eq(appointments.id, id)));
}

/** Locks the row for the rest of the transaction (status changes, reschedule). */
export async function findByIdForUpdate(id, tx) {
  return one(await tx.select().from(appointments).where(eq(appointments.id, id)).for('update'));
}

/** Full view: appointment + department + company place + company + customer. */
const detailColumns = {
  appointment: appointments,
  departmentName: departments.name,
  branchName: branches.name,
  branchSlug: branches.slug,
  timezone: branches.timezone,
  cancellationCutoffHours: branches.cancellationCutoffHours,
  allowReschedule: branches.allowReschedule,
  acceptCash: branches.acceptCash,
  cancellationPolicyText: branches.cancellationPolicyText,
  businessName: businesses.name,
  businessSlug: businesses.slug,
  businessLogo: businesses.logoPath,
  customerName: users.name,
  customerPhone: users.phone,
  customerLanguage: users.language,
};

function detailQuery(tx) {
  return exec(tx)
    .select(detailColumns)
    .from(appointments)
    .innerJoin(departments, eq(departments.id, appointments.departmentId))
    .innerJoin(branches, eq(branches.id, appointments.branchId))
    .innerJoin(businesses, eq(businesses.id, appointments.businessId))
    .innerJoin(users, eq(users.id, appointments.customerId));
}

export async function findDetailById(id, tx) {
  return one(await detailQuery(tx).where(eq(appointments.id, id)));
}

export async function findDetailByReference(reference, tx) {
  return one(await detailQuery(tx).where(eq(appointments.reference, reference)));
}

export async function listForCustomer(customerId, tx) {
  return detailQuery(tx).where(eq(appointments.customerId, customerId)).orderBy(desc(appointments.startsAt)).limit(100);
}

/**
 * Company list. `branchIds` = null means every company (platform admin).
 * Filters: date, departmentId, status, q (reference, phone or name).
 */
export async function listForStaff({ branchIds, date, departmentId, status, q, limit = 100 }, tx) {
  const conditions = [];
  if (branchIds) conditions.push(branchIds.length ? inArray(appointments.branchId, branchIds) : sql`false`);
  if (date) conditions.push(eq(appointments.localDate, date));
  if (departmentId) conditions.push(eq(appointments.departmentId, departmentId));
  if (status) conditions.push(eq(appointments.status, status));
  if (q) conditions.push(or(like(appointments.reference, `%${q}%`), like(users.phone, `%${q}%`), like(users.name, `%${q}%`)));
  return detailQuery(tx)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(date ? asc(appointments.startsAt) : desc(appointments.startsAt))
    .limit(limit);
}

/**
 * Status change guarded by the current status (and optionally payment status).
 * Returns null if the appointment was already changed by someone else.
 */
export async function transition(id, { from, paymentFrom }, data, tx) {
  const conditions = [inArray(appointments.status, from)];
  if (paymentFrom) conditions.push(inArray(appointments.paymentStatus, paymentFrom));
  return updateOne(appointments, id, data, tx, ...conditions);
}

export async function update(id, data, tx) {
  return updateOne(appointments, id, data, tx);
}

/** Does the customer have another active booking in this department on that day? */
export async function hasActiveOnDay(customerId, departmentId, localDate, exceptId, tx) {
  const [row] = await exec(tx)
    .select({ n: sql`count(*)`.mapWith(Number) })
    .from(appointments)
    .where(
      and(
        eq(appointments.customerId, customerId),
        eq(appointments.departmentId, departmentId),
        eq(appointments.localDate, localDate),
        inArray(appointments.status, ['held', 'pending', 'confirmed']),
        sql`${appointments.id} <> ${exceptId}`,
      ),
    );
  return row.n > 0;
}

/** How many bookings of these places are in `status` (the clinic's "waiting for you" badge). */
export async function countByStatus(branchIds, status, tx) {
  if (branchIds && !branchIds.length) return 0;
  const [row] = await exec(tx)
    .select({ n: sql`count(*)`.mapWith(Number) })
    .from(appointments)
    .where(and(eq(appointments.status, status), branchIds ? inArray(appointments.branchId, branchIds) : undefined));
  return row.n;
}

/** Bookings still waiting for the clinic when their time has come (the clinic never decided). */
export async function duePending(limit, tx) {
  return exec(tx)
    .select({ id: appointments.id })
    .from(appointments)
    .where(and(eq(appointments.status, 'pending'), lte(appointments.startsAt, new Date())))
    .limit(limit);
}

export async function countRefundsDue(tx) {
  const [row] = await exec(tx).select({ n: sql`count(*)`.mapWith(Number) }).from(appointments).where(eq(appointments.paymentStatus, 'refund_due'));
  return row.n;
}

/** Paid bookings the platform must give back (cancelled after payment), oldest first. */
export async function listRefunds(statuses, limit, tx) {
  return detailQuery(tx)
    .where(inArray(appointments.paymentStatus, statuses))
    .orderBy(statuses.includes('refunded') ? desc(appointments.refundedAt) : asc(appointments.cancelledAt))
    .limit(limit);
}

/** Unpaid holds whose time is up. */
export async function dueHolds(limit, tx) {
  return exec(tx)
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.status, 'held'),
        eq(appointments.paymentStatus, 'unpaid'),
        lte(appointments.holdExpiresAt, new Date()),
      ),
    )
    .limit(limit);
}

/**
 * Day close: confirmed appointments of earlier days count as attended (completed) unless the
 * company marked them as a no-show. Returns the rows it completed.
 */
export async function completePastDays(branchId, today, tx) {
  const past = await exec(tx)
    .select({ id: appointments.id })
    .from(appointments)
    .where(and(eq(appointments.branchId, branchId), eq(appointments.status, 'confirmed'), lt(appointments.localDate, today)))
    .for('update');
  if (past.length) {
    await exec(tx)
      .update(appointments)
      .set({ status: 'completed', completedAt: new Date() })
      .where(inArray(appointments.id, past.map((r) => r.id)));
  }
  return past;
}

/** Marks the reminder as sent — true only for the first caller (and only while still confirmed). */
export async function claimReminder(id, tx) {
  const result = await exec(tx)
    .update(appointments)
    .set({ reminderSentAt: new Date() })
    .where(and(eq(appointments.id, id), eq(appointments.status, 'confirmed'), sql`${appointments.reminderSentAt} is null`));
  return affected(result) > 0;
}

/**
 * Confirmed appointments whose reminder is due now: starting within `minutesBefore` minutes,
 * not reminded yet, and confirmed before that window began (late bookings get no reminder).
 */
export async function dueReminders(minutesBefore, limit, tx) {
  const now = new Date();
  const windowEnd = new Date(now.getTime() + minutesBefore * 60_000);
  return exec(tx)
    .select({ id: appointments.id, startsAt: appointments.startsAt })
    .from(appointments)
    .where(
      and(
        eq(appointments.status, 'confirmed'),
        sql`${appointments.reminderSentAt} is null`,
        sql`${appointments.startsAt} > ${now}`,
        lte(appointments.startsAt, windowEnd),
        sql`${appointments.confirmedAt} <= ${appointments.startsAt} - interval ${minutesBefore} minute`,
      ),
    )
    .limit(limit);
}

// ── Events ─────────────────────────────────────────────────────

export async function addEvent(appointmentId, type, actorUserId, data, tx) {
  await exec(tx).insert(appointmentEvents).values({ appointmentId, type, actorUserId, data });
}

export async function listEvents(appointmentId, tx) {
  return exec(tx)
    .select({ event: appointmentEvents, actorName: users.name, actorRole: users.role })
    .from(appointmentEvents)
    .leftJoin(users, eq(users.id, appointmentEvents.actorUserId))
    .where(eq(appointmentEvents.appointmentId, appointmentId))
    .orderBy(asc(appointmentEvents.createdAt));
}
