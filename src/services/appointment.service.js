// Booking a date with a company.
//
//   1. customer picks a department (its consultation price), then a free time
//        │ hold(): one place on the slot is reserved atomically (no overbooking)
//        ▼
//   held + payment unpaid ── hold time runs out ──▶ expired (place released)
//        │ 2. customer chooses how to pay
//        ├─ cash at the clinic (chooseCash) ─────────────────────────────▶ pending (payment at_clinic)
//        └─ online, Whish Pay (payment.service): the patient pays on Whish's page; when Whish's
//           status API says success ──▶ pending + payment confirmed (a failed try: pay again)
//        ▼
//   pending ── 3. the clinic accepts ──▶ confirmed
//           ── the clinic declines  ──▶ cancelled (a paid booking → refund_due)
//           ── nobody decided by the start time ──▶ cancelled (same)
//   (a booking of a service the doctor offered skips step 3: it is confirmed once paid / cash chosen)
//
//   confirmed ──the company marks it after the start time──▶ completed (attended) | no_show
//             ──day close (next day), not marked───────────▶ completed
//   held + unpaid, or pending ──customer cancels / moves it──▶ at once (after a confirmation)
//   confirmed ──customer asks to cancel / move──▶ the company decides (change-request.service)
//   held/pending/confirmed ──the company cancels──▶ cancelled (place released)
//   a paid booking that gets cancelled → payment refund_due: the platform admin sends the whole
//   amount back (payment.service markRefunded) → refunded
//   confirmed/completed → the doctor may offer a service (offer.service); completed → one review.
//
// The customer pays the consultation (or service) price only. The platform's commission
// (Admin → Settings, 0.50 by default) is snapshotted on the booking as platformFee and is paid by
// the company (settlement). A price of 0 skips payment and goes straight to the clinic.
import { transaction, isUniqueViolation } from '../config/db.js';
import { env } from '../config/env.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as slotModel from '../models/slot.model.js';
import * as departmentModel from '../models/department.model.js';
import * as noteModel from '../models/note.model.js';
import * as paymentModel from '../models/payment.model.js';
import * as reviewModel from '../models/review.model.js';
import * as userModel from '../models/user.model.js';
import * as access from './access.service.js';
import * as audit from './audit.service.js';
import * as settings from './settings.service.js';
import * as notifications from './notification.service.js';
import * as changeRequests from './change-request.service.js';
import * as changeRequestModel from '../models/change-request.model.js';
import * as offerModel from '../models/offer.model.js';
import { appointmentReference } from '../utils/codes.js';
import { SERVICE_CURRENCY, PAYMENT_LINK_TTL_MS } from '../config/constants.js';
import { formatMoney, isFree } from '../utils/money.js';
import { formatDate, hhmm, todayIn } from '../utils/dates.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

const appointmentLink = (reference) => notifications.absoluteUrl(`/me/appointments/${reference}`);

/** Text variables shared by appointment SMS messages. */
function smsVars(appointment, branch) {
  return {
    ref: appointment.reference,
    branch: branch.name,
    date: formatDate(appointment.localDate, branch.timezone),
    time: hhmm(appointment.localTime),
    amount: formatMoney(appointment.amountDue, appointment.currency),
    link: notifications.absoluteUrl(`/me/appointments/${appointment.reference}/pay`),
  };
}

/**
 * A department customers may book a consultation in now: active, in a live company. Services are
 * booked only through the doctor's offer (offer.service.js).
 */
export async function loadBookableDepartment(departmentId) {
  const found = await departmentModel.findWithBranch(Number(departmentId));
  if (!found || !found.department.isActive || !found.branch.isActive || !found.businessLive) throw notFound();
  return found;
}

// ─── Booking ────────────────────────────────────────────────────────────────

/**
 * Books a consultation: a free time of the department, at the department's consultation price.
 * The price and the commission are snapshotted. A price of 0 skips payment.
 */
export async function hold(customer, departmentId, { slotId, note }) {
  const { department, branch } = await loadBookableDepartment(departmentId);
  const price = settings.priceOf(department.consultationPrice, await settings.platformFee());
  return holdSlot(customer, { department, branch, serviceId: null, serviceName: null, price }, { slotId, note });
}

/**
 * Reserves one place on a slot of `department` and creates the booking with the given price
 * snapshot ({ servicePrice, platformFee, total }). Shared by consultations (hold) and procedures
 * the doctor offered (offer.service book). `guard(tx)` runs first inside the transaction
 * (the offer locks itself there); `offerId` links a procedure booking to its offer.
 */
export async function holdSlot(customer, { department, branch, serviceId, serviceName, price, offerId = null, guard = null }, { slotId, note }) {
  const free = isFree(price.total);
  const holdMinutes = free ? 0 : await settings.holdMinutesFor(branch);
  // Nothing to pay: a consultation goes straight to the clinic, a service the doctor offered is booked.
  const freeStatus = offerId ? 'confirmed' : 'pending';

  return transaction(async (tx) => {
    if (guard) await guard(tx);
    const slot = await slotModel.findById(Number(slotId), tx);
    if (!slot || slot.departmentId !== department.id) throw notFound();
    const earliest = Date.now() + branch.minNoticeMinutes * 60_000;
    if (new Date(slot.startsAt).getTime() < earliest) throw badRequest(t('appointment.slotTooSoon'));

    // The capacity guard: succeeds only while reserved_count < capacity.
    const reserved = await slotModel.reserve(slot.id, tx);
    if (!reserved) throw conflict(t('appointment.slotTaken'));

    const now = new Date();
    let appointment;
    try {
      appointment = await appointmentModel.create(
        {
          reference: appointmentReference(),
          slotId: slot.id,
          businessId: department.businessId,
          branchId: department.branchId,
          departmentId: department.id,
          customerId: customer.id,
          startsAt: slot.startsAt,
          localDate: slot.localDate,
          localTime: slot.localTime,
          status: free ? freeStatus : 'held',
          holdExpiresAt: free ? null : new Date(now.getTime() + holdMinutes * 60_000),
          serviceId,
          serviceName,
          offerId,
          servicePrice: price.servicePrice,
          platformFee: price.platformFee,
          amountDue: price.total,
          currency: SERVICE_CURRENCY,
          feeType: 'full',
          paymentStatus: free ? 'not_required' : 'unpaid',
          confirmedAt: free && offerId ? now : null,
          customerNote: note || null,
        },
        tx,
      );
    } catch (err) {
      if (isUniqueViolation(err, 'appointments_one_active_per_day')) throw conflict(t('appointment.duplicateDay'));
      throw err;
    }

    await appointmentModel.addEvent(appointment.id, free ? freeStatus : 'held', customer.id, null, tx);
    const vars = smsVars(appointment, branch);
    if (free) await notifyStep(tx, appointment, { customer, branchName: branch.name, timezone: branch.timezone });
    else {
      await notifications.queueSms(tx, {
        to: customer.phone,
        kind: 'hold_created',
        body: notifications.message('holdCreated', { ...vars, minutes: holdMinutes }),
        userId: customer.id,
        appointmentId: appointment.id,
      });
    }

    // Hold expiry and the reminder are handled by the job sweep (see jobs/index.js).
    return appointment;
  });
}

/**
 * Tells the customer where the booking is now: sent to the clinic (pending) or confirmed.
 * `who` = { customer?, phone?, language?, branchName, timezone } (the customer row when at hand).
 */
export async function notifyStep(tx, appointment, who) {
  const phone = who.customer?.phone ?? who.phone;
  const language = who.customer?.language ?? who.language;
  const link = appointmentLink(appointment.reference);
  const vars = {
    ref: appointment.reference,
    branch: who.branchName,
    date: formatDate(appointment.localDate, who.timezone),
    time: hhmm(appointment.localTime),
    link,
  };
  const confirmed = appointment.status === 'confirmed';
  await notifications.asRecipient(language, () => notifications.notifyCustomer(tx, {
    userId: appointment.customerId,
    phone,
    kind: confirmed ? 'appointment_confirmed' : 'appointment_pending',
    title: t(confirmed ? 'appointment.confirmedTitle' : 'appointment.pendingTitle'),
    body: notifications.message(confirmed ? 'appointmentConfirmed' : 'appointmentPending', vars),
    link,
    appointmentId: appointment.id,
  }));
}

/**
 * The customer will pay cash at the clinic: nothing to check. The booking goes to the clinic
 * (pending); a service the doctor offered is confirmed at once. Not while a Whish payment of this
 * booking may still go through (its link is open), or the patient could pay twice.
 */
export async function chooseCash(customer, reference) {
  const detail = await customerDetailOrThrow(customer, reference);
  const a = detail.appointment;
  if (!detail.acceptCash) throw badRequest(t('payment.cashNotAccepted'));
  if (a.status !== 'held' || a.paymentStatus !== 'unpaid') throw badRequest(t('payment.cannotSubmit'));
  if (a.holdExpiresAt && new Date(a.holdExpiresAt) <= new Date()) throw badRequest(t('appointment.holdExpired'));
  const open = await paymentModel.latestPending(a.id);
  if (open && Date.now() - new Date(open.createdAt).getTime() < PAYMENT_LINK_TTL_MS) throw badRequest(t('payment.inProgress'));

  return transaction(async (tx) => {
    const next = a.offerId ? 'confirmed' : 'pending';
    const updated = await appointmentModel.transition(
      a.id,
      { from: ['held'], paymentFrom: ['unpaid'] },
      { status: next, paymentMethod: 'cash', paymentStatus: 'at_clinic', holdExpiresAt: null, confirmedAt: next === 'confirmed' ? new Date() : null },
      tx,
    );
    if (!updated) throw conflict(t('payment.cannotSubmit'));
    await appointmentModel.addEvent(a.id, 'cash_chosen', customer.id, null, tx);
    await notifyStep(tx, updated, { customer, branchName: detail.branchName, timezone: detail.timezone });
    return updated;
  });
}

/** New bookings waiting for this clinic's decision (the menu badge and the overview list). */
export async function countAwaitingClinic(user) {
  const branchIds = await access.accessibleBranchIds(user);
  return appointmentModel.countByStatus(branchIds, 'pending');
}

/** The clinic accepts a new booking: it is confirmed and the customer is told. */
export async function acceptByClinic(user, appointmentId, ip) {
  const appointment = await appointmentModel.findById(Number(appointmentId));
  await access.assertRecordAccess(user, appointment);
  return transaction(async (tx) => {
    const updated = await appointmentModel.transition(appointment.id, { from: ['pending'] }, { status: 'confirmed', confirmedAt: new Date() }, tx);
    if (!updated) throw conflict(t('owner.alreadyHandled'));
    await appointmentModel.addEvent(appointment.id, 'accepted', user.id, null, tx);
    await audit.log(tx, { actor: user, action: 'appointment.accept', entityType: 'appointment', entityId: appointment.id, businessId: appointment.businessId, ip });
    const detail = await appointmentModel.findDetailById(appointment.id, tx);
    await notifyStep(tx, updated, { phone: detail.customerPhone, language: detail.customerLanguage, branchName: detail.branchName, timezone: detail.timezone });
    return updated;
  });
}

/**
 * Cancels a booking that waits for the clinic (the clinic declined, or nobody decided by the start
 * time). The place is released; a paid booking is refunded in full.
 */
async function cancelPending(appointmentId, { actorId, reason, event }) {
  return transaction(async (tx) => {
    const locked = await appointmentModel.findByIdForUpdate(appointmentId, tx);
    if (!locked || locked.status !== 'pending') return null;
    const cancelled = await appointmentModel.transition(
      locked.id,
      { from: ['pending'] },
      { status: 'cancelled', cancelledAt: new Date(), cancelledById: actorId, cancelReason: reason || null, ...refundPatch(locked) },
      tx,
    );
    if (!cancelled) return null;
    await slotModel.release(locked.slotId, tx);
    await changeRequests.closeForAppointment(locked.id, tx);
    await appointmentModel.addEvent(locked.id, event, actorId, { reason }, tx);
    const detail = await appointmentModel.findDetailById(locked.id, tx);
    await notifications.asRecipient(detail.customerLanguage, () => notifications.notifyCustomer(tx, {
      userId: locked.customerId,
      phone: detail.customerPhone,
      kind: 'appointment_cancelled',
      title: detail.businessName,
      body: notifications.message(cancelled.paymentStatus === 'refund_due' ? 'clinicDeclinedRefund' : 'clinicDeclined', {
        ref: locked.reference, branch: detail.businessName, amount: formatMoney(locked.amountDue, locked.currency),
      }),
      link: appointmentLink(locked.reference),
      appointmentId: locked.id,
    }));
    return cancelled;
  });
}

/** The clinic turns a new booking down (with an optional reason the customer sees). */
export async function declineByClinic(user, appointmentId, reason, ip) {
  const appointment = await appointmentModel.findById(Number(appointmentId));
  await access.assertRecordAccess(user, appointment);
  const cancelled = await cancelPending(appointment.id, { actorId: user.id, reason, event: 'declined' });
  if (!cancelled) throw conflict(t('owner.alreadyHandled'));
  await transaction((tx) => audit.log(tx, { actor: user, action: 'appointment.decline', entityType: 'appointment', entityId: appointment.id, businessId: appointment.businessId, after: { reason }, ip }));
  return cancelled;
}

/** Job sweep: bookings the clinic never decided on are cancelled at their start time. */
export async function expireUndecided() {
  const due = await appointmentModel.duePending(200);
  let n = 0;
  for (const { id } of due) if (await cancelPending(id, { actorId: null, reason: t('appointment.reasonNoDecision'), event: 'not_decided' })) n += 1;
  return n;
}

/** Releases an unpaid hold whose time is up (job sweep). */
export async function expireHold(appointmentId) {
  return transaction(async (tx) => {
    const appointment = await appointmentModel.findByIdForUpdate(appointmentId, tx);
    if (!appointment || appointment.status !== 'held' || appointment.paymentStatus !== 'unpaid') return false;
    if (!appointment.holdExpiresAt || new Date(appointment.holdExpiresAt) > new Date()) return false;

    await appointmentModel.update(appointment.id, { status: 'expired', expiredAt: new Date(), holdExpiresAt: null }, tx);
    await slotModel.release(appointment.slotId, tx);
    await appointmentModel.addEvent(appointment.id, 'expired', null, null, tx);
    const customer = await userModel.findById(appointment.customerId, tx);
    await notifications.asRecipient(customer?.language, () => notifications.queueSms(tx, {
      to: customer?.phone,
      kind: 'hold_expired',
      body: notifications.message('holdExpired', { ref: appointment.reference }),
      userId: appointment.customerId,
      appointmentId: appointment.id,
    }));
    return true;
  });
}

export async function expireDueHolds() {
  const due = await appointmentModel.dueHolds(200);
  let expired = 0;
  for (const { id } of due) if (await expireHold(id)) expired += 1;
  return expired;
}

// ─── Cancel / reschedule ────────────────────────────────────────────────────

/**
 * A paid booking that is cancelled owes the customer the whole amount back (client decision,
 * site fee included): payment status refund_due until the platform admin sends it.
 */
export const refundPatch = (appointment) =>
  appointment.paymentStatus === 'confirmed' && !isFree(appointment.amountDue) ? { paymentStatus: 'refund_due' } : {};

/**
 * Not accepted by the clinic yet: the customer may cancel or move the booking without asking.
 * (held + unpaid, or pending: cash, or paid and waiting for the clinic.)
 */
const unpaidHold = (a) => (a.status === 'held' && a.paymentStatus === 'unpaid') || a.status === 'pending';

async function customerDetailOrThrow(customer, reference) {
  const detail = await appointmentModel.findDetailByReference(String(reference));
  if (!detail || detail.appointment.customerId !== customer.id) throw notFound();
  return detail;
}

/**
 * The customer cancels a booking they have not paid yet. A confirmed booking needs the company's
 * approval (change-request.service request), and one whose payment is being checked waits.
 */
export async function cancelByCustomer(customer, reference) {
  const detail = await customerDetailOrThrow(customer, reference);
  const { appointment } = detail;
  if (!unpaidHold(appointment)) throw badRequest(t('requests.notPossible'));

  return transaction(async (tx) => {
    const locked = await appointmentModel.findByIdForUpdate(appointment.id, tx);
    if (!unpaidHold(locked)) throw conflict(t('common.errorGeneric'));
    const cancelled = await appointmentModel.transition(
      appointment.id,
      { from: [locked.status], paymentFrom: [locked.paymentStatus] },
      { status: 'cancelled', cancelledAt: new Date(), cancelledById: customer.id, holdExpiresAt: null, ...refundPatch(locked) },
      tx,
    );
    if (!cancelled) throw conflict(t('common.errorGeneric'));
    await slotModel.release(appointment.slotId, tx);
    await appointmentModel.addEvent(appointment.id, 'cancelled', customer.id, null, tx);
    return cancelled;
  });
}

/** The company (or the platform admin) cancels; the customer is told by SMS. */
export async function cancelByStaff(user, appointmentId, reason, ip) {
  const appointment = await appointmentModel.findById(Number(appointmentId));
  await access.assertRecordAccess(user, appointment);

  return transaction(async (tx) => {
    const locked = await appointmentModel.findByIdForUpdate(appointment.id, tx);
    const cancelled = await appointmentModel.transition(
      appointment.id,
      { from: ['held', 'pending', 'confirmed'] },
      { status: 'cancelled', cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason || null, holdExpiresAt: null, ...refundPatch(locked) },
      tx,
    );
    if (!cancelled) throw conflict(t('owner.alreadyHandled'));
    await slotModel.release(appointment.slotId, tx);
    await changeRequests.closeForAppointment(appointment.id, tx);

    await appointmentModel.addEvent(appointment.id, 'cancelled', user.id, { reason }, tx);
    await audit.log(tx, { actor: user, action: 'appointment.cancel', entityType: 'appointment', entityId: appointment.id, businessId: appointment.businessId, after: { reason }, ip });
    const detail = await appointmentModel.findDetailById(appointment.id, tx);
    await notifications.asRecipient(detail.customerLanguage, () => notifications.queueSms(tx, {
      to: detail.customerPhone,
      kind: 'appointment_cancelled',
      body: notifications.message(cancelled.paymentStatus === 'refund_due' ? 'appointmentCancelledRefund' : 'appointmentCancelled', {
        ref: appointment.reference, branch: detail.businessName, amount: formatMoney(appointment.amountDue, appointment.currency),
      }),
      userId: appointment.customerId,
      appointmentId: appointment.id,
    }));
    return cancelled;
  });
}

/**
 * Moves a booking the customer has not paid yet to another free time of the same department.
 * (A confirmed booking is moved only with the company's approval: change-request.service.)
 */
export async function reschedule(customer, reference, newSlotId) {
  const detail = await customerDetailOrThrow(customer, reference);
  const { appointment } = detail;
  if (!detail.allowReschedule) throw badRequest(t('appointment.rescheduleNotAllowed'));
  if (!unpaidHold(appointment)) throw badRequest(t('requests.notPossible'));
  const { branch } = await loadBookableDepartment(appointment.departmentId);

  return transaction(async (tx) => {
    const locked = await appointmentModel.findByIdForUpdate(appointment.id, tx);
    if (!unpaidHold(locked)) throw conflict(t('common.errorGeneric'));

    const slot = await slotModel.findById(Number(newSlotId), tx);
    if (!slot || slot.departmentId !== locked.departmentId || slot.id === locked.slotId) throw notFound();
    if (new Date(slot.startsAt).getTime() < Date.now() + branch.minNoticeMinutes * 60_000) throw badRequest(t('appointment.slotTooSoon'));

    const reserved = await slotModel.reserve(slot.id, tx);
    if (!reserved) throw conflict(t('appointment.slotTaken'));
    await slotModel.release(locked.slotId, tx);

    let updated;
    try {
      updated = await appointmentModel.update(
        locked.id,
        { slotId: slot.id, startsAt: slot.startsAt, localDate: slot.localDate, localTime: slot.localTime, reminderSentAt: null },
        tx,
      );
    } catch (err) {
      if (isUniqueViolation(err, 'appointments_one_active_per_day')) throw conflict(t('appointment.duplicateDay'));
      throw err;
    }
    await appointmentModel.addEvent(
      locked.id,
      'rescheduled',
      customer.id,
      { from: `${locked.localDate} ${hhmm(locked.localTime)}`, to: `${slot.localDate} ${hhmm(slot.localTime)}` },
      tx,
    );
    return updated;
  });
}

// ─── Attendance (the company, after the start time) ─────────────────────────

const ATTENDANCE = {
  // The customer came. Also corrects a no-show marked by mistake.
  attended: { from: ['confirmed', 'no_show'], data: () => ({ status: 'completed', completedAt: new Date(), noShowAt: null }), event: 'completed' },
  // The customer did not come. Also corrects an "attended" (or the day close) set by mistake.
  no_show: { from: ['confirmed', 'completed'], data: () => ({ status: 'no_show', noShowAt: new Date(), completedAt: null }), event: 'no_show' },
};

export async function markAttendance(user, appointmentId, outcome) {
  const rule = ATTENDANCE[outcome];
  if (!rule) throw notFound();
  const appointment = await appointmentModel.findById(Number(appointmentId));
  await access.assertRecordAccess(user, appointment);
  if (new Date(appointment.startsAt) > new Date()) throw badRequest(t('owner.attendanceTooEarly'));

  return transaction(async (tx) => {
    const updated = await appointmentModel.transition(appointment.id, { from: rule.from }, rule.data(), tx);
    if (!updated) throw conflict(t('owner.alreadyHandled'));
    await appointmentModel.addEvent(appointment.id, rule.event, user.id, null, tx);
    return updated;
  });
}

/** Sends one reminder; the conditional claim makes sure it goes out only once. */
export async function sendReminder(appointmentId) {
  const detail = await appointmentModel.findDetailById(appointmentId);
  if (!detail) return;
  const { appointment } = detail;

  await transaction(async (tx) => {
    if (!(await appointmentModel.claimReminder(appointment.id, tx))) return;
    await notifications.asRecipient(detail.customerLanguage, () => notifications.notifyCustomer(tx, {
      userId: appointment.customerId,
      phone: detail.customerPhone,
      kind: 'reminder',
      title: detail.businessName,
      body: notifications.message('reminder', { ref: appointment.reference, branch: detail.branchName, time: hhmm(appointment.localTime) }),
      link: appointmentLink(appointment.reference),
      appointmentId: appointment.id,
    }));
  });
}

/** Job sweep: the one reminder, due REMINDER_MINUTES_BEFORE minutes (15) before the start. */
export async function sendDueReminders() {
  const due = await appointmentModel.dueReminders(env.REMINDER_MINUTES_BEFORE, 100);
  for (const { id } of due) await sendReminder(id);
  return due.length;
}

/** Day close: confirmed appointments of past days that nobody marked count as attended. */
export async function closePastDays(branch) {
  return transaction((tx) => appointmentModel.completePastDays(branch.id, todayIn(branch.timezone), tx));
}

// ─── Read models ────────────────────────────────────────────────────────────

const ACTIVE = ['held', 'pending', 'confirmed'];

export async function listForCustomer(customer) {
  const all = await appointmentModel.listForCustomer(customer.id);
  const now = Date.now();
  const upcoming = all
    .filter((a) => ACTIVE.includes(a.appointment.status) && new Date(a.appointment.startsAt).getTime() > now - 6 * 3600_000)
    .reverse();
  const past = all.filter((a) => !upcoming.includes(a));
  return { upcoming, past };
}

/** Customer view of one appointment — notes are limited to customer + shared kinds. */
export async function customerView(customer, reference) {
  const detail = await customerDetailOrThrow(customer, reference);
  const id = detail.appointment.id;
  const [events, notes, payments, review, requests, offers] = await Promise.all([
    appointmentModel.listEvents(id),
    noteModel.list({ appointmentId: id, kinds: ['customer', 'shared'] }),
    paymentModel.listForAppointment(id),
    reviewModel.findByAppointment(id),
    changeRequestModel.listForAppointment(id),
    offerModel.listForConsultation(id), // procedures the doctor set after this visit
  ]);
  return { ...detail, events, notes, payments, review, requests, offers: offers.filter((o) => o.status !== 'withdrawn') };
}

export async function listForStaff(user, filters) {
  const branchIds = await access.accessibleBranchIds(user);
  return appointmentModel.listForStaff({ ...filters, branchIds });
}

/** Company view — includes internal notes. Payment decisions are read-only here. */
export async function staffView(user, appointmentId) {
  const detail = await appointmentModel.findDetailById(Number(appointmentId));
  if (!detail) throw notFound();
  await access.assertRecordAccess(user, detail.appointment);
  const id = detail.appointment.id;
  const [events, notes, payments, requests] = await Promise.all([
    appointmentModel.listEvents(id),
    noteModel.list({ appointmentId: id, kinds: ['customer', 'internal', 'shared'] }),
    paymentModel.listForAppointment(id),
    changeRequestModel.listForAppointment(id),
  ]);
  return { ...detail, events, notes, payments, requests };
}
