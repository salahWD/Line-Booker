// Booking a date with a company.
//
//   1. customer picks a service, then a free time of its department
//        │ hold(): one place on the slot is reserved atomically (no overbooking)
//        ▼
//   held  + payment unpaid ── hold time runs out ──▶ expired (place released)
//        │ 2. customer pays: "I transferred the money"  (payment.service)
//        ▼
//   held  + payment awaiting_verification   (slot stays reserved, no time limit)
//        │ platform admin approves ──▶ confirmed + payment confirmed
//        │ platform admin rejects  ──▶ cancelled + payment rejected (place released)
//        ▼
//   confirmed ──the company marks it after the start time──▶ completed (attended) | no_show
//             ──day close (next day), not marked───────────▶ completed
//   held + unpaid ──customer cancels / moves it──▶ at once (after a confirmation)
//   confirmed ──customer asks to cancel / move──▶ the company decides (change-request.service)
//   held/confirmed ──the company cancels──▶ cancelled (place released)
//   a paid booking that gets cancelled → payment refund_due: the platform admin sends the whole
//   amount back (payment.service markRefunded) → refunded
//   completed → the customer may leave one review; the doctor may set a procedure (offer.service).
//
// Price = the service's price + the platform fee. A total of 0 skips payment and the appointment
// is confirmed immediately.
import { transaction, isUniqueViolation } from '../config/db.js';
import { env } from '../config/env.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as slotModel from '../models/slot.model.js';
import * as departmentModel from '../models/department.model.js';
import * as serviceModel from '../models/service.model.js';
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
import { SERVICE_CURRENCY } from '../config/constants.js';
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

export async function loadBookableDepartment(departmentId) {
  const found = await departmentModel.findWithBranch(Number(departmentId));
  if (!found || !found.department.isActive || !found.branch.isActive || !found.businessLive) throw notFound();
  return found;
}

/**
 * A service customers may book themselves now: an active consultation, in an active department of
 * a live company. Procedures are booked only through the doctor's offer (offer.service.js).
 */
export async function loadBookableService(serviceId) {
  const service = await serviceModel.findById(Number(serviceId));
  if (!service || !service.isActive || service.kind !== 'consultation') throw notFound();
  const found = await loadBookableDepartment(service.departmentId);
  return { ...found, service };
}

// ─── Booking ────────────────────────────────────────────────────────────────

/**
 * Books a free time for a service. The price is snapshotted: service price + the platform fee
 * (Admin → Settings). Only a total of 0 skips payment and confirms at once.
 */
export async function hold(customer, serviceId, { slotId, note }) {
  const { department, branch, service } = await loadBookableService(serviceId);
  const price = settings.priceOf(service.price, await settings.platformFee());
  return holdSlot(customer, { department, branch, serviceId: service.id, serviceName: service.name, price }, { slotId, note });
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
          status: free ? 'confirmed' : 'held',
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
          confirmedAt: free ? now : null,
          customerNote: note || null,
        },
        tx,
      );
    } catch (err) {
      if (isUniqueViolation(err, 'appointments_one_active_per_day')) throw conflict(t('appointment.duplicateDay'));
      throw err;
    }

    await appointmentModel.addEvent(appointment.id, free ? 'confirmed' : 'held', customer.id, null, tx);
    const vars = smsVars(appointment, branch);
    await notifications.queueSms(tx, {
      to: customer.phone,
      kind: free ? 'appointment_confirmed' : 'hold_created',
      body: free
        ? notifications.message('appointmentConfirmed', { ...vars, link: appointmentLink(appointment.reference) })
        : notifications.message('holdCreated', { ...vars, minutes: holdMinutes }),
      userId: customer.id,
      appointmentId: appointment.id,
    });

    // Hold expiry and the reminder are handled by the job sweep (see jobs/index.js).
    return appointment;
  });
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

/** Not paid yet: the customer may cancel or move the booking without asking the company. */
const unpaidHold = (a) => a.status === 'held' && a.paymentStatus === 'unpaid';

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
  if (appointment.paymentStatus === 'awaiting_verification') throw badRequest(t('requests.waitForPayment'));
  if (!unpaidHold(appointment)) throw badRequest(t('requests.notPossible'));

  return transaction(async (tx) => {
    const cancelled = await appointmentModel.transition(
      appointment.id,
      { from: ['held'], paymentFrom: ['unpaid'] },
      { status: 'cancelled', cancelledAt: new Date(), cancelledById: customer.id, holdExpiresAt: null },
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
      { from: ['held', 'confirmed'] },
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
  if (appointment.paymentStatus === 'awaiting_verification') throw badRequest(t('requests.waitForPayment'));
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

const ACTIVE = ['held', 'confirmed'];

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
  const [events, notes, submissions, review, requests, offers] = await Promise.all([
    appointmentModel.listEvents(id),
    noteModel.list({ appointmentId: id, kinds: ['customer', 'shared'] }),
    paymentModel.listForAppointment(id),
    reviewModel.findByAppointment(id),
    changeRequestModel.listForAppointment(id),
    offerModel.listForConsultation(id), // procedures the doctor set after this visit
  ]);
  return { ...detail, events, notes, submissions, review, requests, offers: offers.filter((o) => o.status !== 'withdrawn') };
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
  const [events, notes, submissions, requests] = await Promise.all([
    appointmentModel.listEvents(id),
    noteModel.list({ appointmentId: id, kinds: ['customer', 'internal', 'shared'] }),
    paymentModel.listForAppointment(id),
    changeRequestModel.listForAppointment(id),
  ]);
  return { ...detail, events, notes, submissions, requests };
}
