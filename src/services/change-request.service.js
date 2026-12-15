// Cancelling or moving a booking (client item 9).
//
//   not paid yet (held + unpaid)       → the customer cancels or moves it at once (after a confirmation)
//   payment being checked              → nothing until the platform admin decides
//   confirmed                          → the customer sends a REQUEST; the company decides:
//
//   request: pending ──company approves──▶ approved  (cancel: booking cancelled, paid amount due back
//        │                                            in full; move: booking moved to the new time)
//        ├──company rejects (reason)────▶ rejected   (booking unchanged)
//        ├──customer withdraws──────────▶ withdrawn
//        └──booking starts / is cancelled▶ expired   (job sweep, or the company cancelling it)
//
// A move request already holds a place on the new time, so an approval can never overbook it.
// The place is given back (same transaction) whenever the request ends without approval.
import { transaction, isUniqueViolation } from '../config/db.js';
import * as requestModel from '../models/change-request.model.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as slotModel from '../models/slot.model.js';
import * as access from './access.service.js';
import * as audit from './audit.service.js';
import * as notifications from './notification.service.js';
import { loadBookableDepartment, refundPatch } from './appointment.service.js';
import { formatDate, hhmm } from '../utils/dates.js';
import { formatMoney } from '../utils/money.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

const link = (reference) => notifications.absoluteUrl(`/me/appointments/${reference}`);

/** Ends a pending request without approving it, giving back the place it held on the new time. */
async function closeRequest(request, status, data, tx) {
  const closed = await requestModel.close(request.id, { status, decidedAt: new Date(), ...data }, tx);
  if (closed?.newSlotId) await slotModel.release(closed.newSlotId, tx);
  return closed;
}

/** The customer asks the company to cancel or move a confirmed booking. */
export async function request(customer, reference, { type, slotId, reason }) {
  const detail = await appointmentModel.findDetailByReference(String(reference));
  if (!detail || detail.appointment.customerId !== customer.id) throw notFound();
  const a = detail.appointment;
  if (a.status !== 'confirmed' || new Date(a.startsAt) <= new Date()) throw badRequest(t('requests.notPossible'));
  if (type === 'reschedule' && !detail.allowReschedule) throw badRequest(t('appointment.rescheduleNotAllowed'));
  const { branch } = type === 'reschedule' ? await loadBookableDepartment(a.departmentId) : { branch: null };

  try {
    return await transaction(async (tx) => {
      const locked = await appointmentModel.findByIdForUpdate(a.id, tx);
      if (locked.status !== 'confirmed') throw badRequest(t('requests.notPossible'));

      let newSlotId = null;
      if (type === 'reschedule') {
        const slot = await slotModel.findById(Number(slotId), tx);
        if (!slot || slot.departmentId !== locked.departmentId || slot.id === locked.slotId) throw notFound();
        if (new Date(slot.startsAt).getTime() < Date.now() + branch.minNoticeMinutes * 60_000) throw badRequest(t('appointment.slotTooSoon'));
        if (slot.localDate !== locked.localDate && (await appointmentModel.hasActiveOnDay(locked.customerId, locked.departmentId, slot.localDate, locked.id, tx))) {
          throw conflict(t('appointment.duplicateDay'));
        }
        if (!(await slotModel.reserve(slot.id, tx))) throw conflict(t('appointment.slotTaken'));
        newSlotId = slot.id;
      }

      const created = await requestModel.create(
        { appointmentId: locked.id, businessId: locked.businessId, customerId: customer.id, type, newSlotId, reason: reason || null },
        tx,
      );
      await appointmentModel.addEvent(locked.id, `${type}_requested`, customer.id, { requestId: created.id }, tx);
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'change_requests_one_pending')) throw conflict(t('requests.alreadyPending'));
    throw err;
  }
}

/** The customer changes their mind while the request is pending. */
export async function withdraw(customer, reference, requestId) {
  const found = await requestModel.findById(Number(requestId));
  if (!found || found.customerId !== customer.id) throw notFound();
  const appointment = await appointmentModel.findById(found.appointmentId);
  if (appointment.reference !== String(reference)) throw notFound();
  return transaction(async (tx) => {
    const closed = await closeRequest(found, 'withdrawn', {}, tx);
    if (!closed) throw conflict(t('requests.alreadyDecided'));
    await appointmentModel.addEvent(found.appointmentId, 'request_withdrawn', customer.id, { requestId: found.id }, tx);
    return closed;
  });
}

async function requestForCompany(user, requestId) {
  const found = await requestModel.findById(Number(requestId));
  await access.assertRecordAccess(user, found);
  return found;
}

/** The company agrees: the booking is cancelled (paid amount due back in full) or moved. */
export async function approve(user, requestId, ip) {
  const found = await requestForCompany(user, requestId);
  return transaction(async (tx) => {
    const locked = await requestModel.findByIdForUpdate(found.id, tx);
    if (locked.status !== 'pending') throw conflict(t('requests.alreadyDecided'));
    const appointment = await appointmentModel.findByIdForUpdate(locked.appointmentId, tx);
    if (appointment.status !== 'confirmed' || new Date(appointment.startsAt) <= new Date()) {
      await closeRequest(locked, 'expired', {}, tx);
      throw conflict(t('requests.tooLate'));
    }

    let updated;
    if (locked.type === 'cancel') {
      updated = await appointmentModel.transition(
        appointment.id,
        { from: ['confirmed'] },
        { status: 'cancelled', cancelledAt: new Date(), cancelledById: user.id, cancelReason: locked.reason || t('requests.cancelledOnRequest'), ...refundPatch(appointment) },
        tx,
      );
      if (!updated) throw conflict(t('owner.alreadyHandled'));
      await slotModel.release(appointment.slotId, tx);
      await appointmentModel.addEvent(appointment.id, 'cancelled', user.id, { requestId: locked.id }, tx);
    } else {
      const slot = await slotModel.findById(locked.newSlotId, tx);
      try {
        updated = await appointmentModel.update(
          appointment.id,
          { slotId: slot.id, startsAt: slot.startsAt, localDate: slot.localDate, localTime: slot.localTime, reminderSentAt: null },
          tx,
        );
      } catch (err) {
        if (isUniqueViolation(err, 'appointments_one_active_per_day')) throw conflict(t('appointment.duplicateDay'));
        throw err;
      }
      await slotModel.release(appointment.slotId, tx); // the new place was reserved by the request
      await appointmentModel.addEvent(
        appointment.id,
        'rescheduled',
        user.id,
        { requestId: locked.id, from: `${appointment.localDate} ${hhmm(appointment.localTime)}`, to: `${slot.localDate} ${hhmm(slot.localTime)}` },
        tx,
      );
    }
    await requestModel.close(locked.id, { status: 'approved', decidedById: user.id, decidedAt: new Date() }, tx);
    await audit.log(tx, { actor: user, action: `request.approve_${locked.type}`, entityType: 'change_request', entityId: locked.id, businessId: locked.businessId, after: { reference: appointment.reference }, ip });

    const detail = await appointmentModel.findDetailById(appointment.id, tx);
    await notifications.asRecipient(detail.customerLanguage, () => {
      const body = locked.type === 'cancel'
        ? notifications.message(updated.paymentStatus === 'refund_due' ? 'cancelApprovedRefund' : 'cancelApproved', {
          ref: appointment.reference, branch: detail.businessName, amount: formatMoney(appointment.amountDue, appointment.currency),
        })
        : notifications.message('rescheduleApproved', {
          ref: appointment.reference, branch: detail.businessName, date: formatDate(updated.localDate, detail.timezone), time: hhmm(updated.localTime), link: link(appointment.reference),
        });
      return notifications.notifyCustomer(tx, {
        userId: appointment.customerId, phone: detail.customerPhone, kind: 'change_decided', title: detail.businessName, body, link: link(appointment.reference), appointmentId: appointment.id,
      });
    });
    return updated;
  });
}

/** The company says no (with a reason the customer sees); the booking stays as it is. */
export async function reject(user, requestId, note, ip) {
  const found = await requestForCompany(user, requestId);
  return transaction(async (tx) => {
    const closed = await closeRequest(found, 'rejected', { decidedById: user.id, decisionNote: note || null }, tx);
    if (!closed) throw conflict(t('requests.alreadyDecided'));
    await appointmentModel.addEvent(found.appointmentId, 'request_rejected', user.id, { requestId: found.id, note }, tx);
    await audit.log(tx, { actor: user, action: `request.reject_${found.type}`, entityType: 'change_request', entityId: found.id, businessId: found.businessId, after: { note }, ip });
    const detail = await appointmentModel.findDetailById(found.appointmentId, tx);
    await notifications.asRecipient(detail.customerLanguage, () => notifications.notifyCustomer(tx, {
      userId: found.customerId,
      phone: detail.customerPhone,
      kind: 'change_decided',
      title: detail.businessName,
      body: notifications.message(found.type === 'cancel' ? 'cancelRejected' : 'rescheduleRejected', { ref: detail.appointment.reference, branch: detail.businessName, note: note || '' }),
      link: link(detail.appointment.reference),
      appointmentId: found.appointmentId,
    }));
    return closed;
  });
}

/** The company cancelled the booking itself: its pending requests end (inside that transaction). */
export async function closeForAppointment(appointmentId, tx) {
  for (const pending of await requestModel.pendingFor([appointmentId], tx)) await closeRequest(pending, 'expired', {}, tx);
}

/** Job sweep: requests whose booking has started (or is no longer confirmed) can't be decided any more. */
export async function expireStale() {
  const stale = await requestModel.listStale(200);
  for (const { id } of stale) {
    await transaction(async (tx) => {
      const found = await requestModel.findByIdForUpdate(id, tx);
      if (found?.status === 'pending') await closeRequest(found, 'expired', {}, tx);
    });
  }
  return stale.length;
}

/** The company's list of requests to decide (owner page + count in the menu). */
export async function pendingForCompany(user) {
  access.assertOwnerOf(user, user.businessId);
  return requestModel.listPending({ businessId: user.businessId });
}

export const countPendingForCompany = (user) => (user.businessId ? requestModel.countPending(user.businessId) : 0);

/** Requests of one booking (newest first) for its pages. */
export const listForAppointment = (appointmentId) => requestModel.listForAppointment(appointmentId);
