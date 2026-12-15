// Paying for a booking (the last step of booking a date).
//
// • Every booking (service price + the platform fee) is paid to the PLATFORM; the admin later
//   settles each company's share (settlement report).
// • How the customer pays comes from the payment provider (src/integrations/payment). Until a
//   gateway (Whish Pay) is connected it is "manual": the customer sends a Whish transfer, then
//   "I transferred the money" records a submission → payment status awaiting_verification.
//   Opening the link or submitting proof NEVER marks anything as paid.
// • Only the platform admin approves or rejects, after checking the Whish account.
// • A paid booking that is cancelled (by the company, or on the customer's approved request) is
//   refund_due: the admin sends the whole amount back through Whish and records the transfer
//   number (markRefunded). Settlement counts only confirmed payments, so it drops out by itself.
import fs from 'node:fs/promises';
import path from 'node:path';
import { transaction } from '../config/db.js';
import { env } from '../config/env.js';
import * as paymentModel from '../models/payment.model.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as slotModel from '../models/slot.model.js';
import * as settingsService from './settings.service.js';
import * as notifications from './notification.service.js';
import * as audit from './audit.service.js';
import { assertPlatformAdmin } from './access.service.js';
import { getPaymentProvider } from '../integrations/payment/index.js';
import { formatMoney, moneyInText } from '../utils/money.js';
import { formatDate, hhmm } from '../utils/dates.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

/** Everything the pay step shows: the amount and its parts, the reference, how to pay. */
export async function checkout(detail) {
  const settings = await settingsService.getSettings();
  const method = await getPaymentProvider().checkout({ detail, settings });
  const a = detail.appointment;
  return {
    method,
    amount: formatMoney(a.amountDue, a.currency),
    // Consultation (or procedure) fee, site fee, total — under the amount.
    price: { servicePrice: a.servicePrice, platformFee: a.platformFee, total: a.amountDue },
    priceLabel: t(a.offerId ? 'price.procedure' : 'price.consultation'),
    reference: a.reference,
    businessName: detail.businessName,
    holdExpiresAt: a.holdExpiresAt,
  };
}

/**
 * Customer says they transferred the money. `file` is the optional proof already
 * checked and saved by the upload middleware.
 */
export async function submitTransfer(customer, reference, { transactionRef }, file) {
  const detail = await appointmentModel.findDetailByReference(String(reference));
  if (!detail || detail.appointment.customerId !== customer.id) throw notFound();
  const a = detail.appointment;
  if (a.status !== 'held' || a.paymentStatus !== 'unpaid') throw badRequest(t('payment.cannotSubmit'));
  if (a.holdExpiresAt && new Date(a.holdExpiresAt) <= new Date()) throw badRequest(t('appointment.holdExpired'));

  return transaction(async (tx) => {
    // The same transfer cannot pay for two bookings. (Not a unique index: rejected numbers may
    // be sent again, and the preview database already holds made-up numbers.)
    if (await paymentModel.refInUse(transactionRef, tx)) throw badRequest(t('payment.refUsed'));
    const updated = await appointmentModel.transition(
      a.id,
      { from: ['held'], paymentFrom: ['unpaid'] },
      // From now on the slot stays reserved until the admin decides.
      { paymentStatus: 'awaiting_verification', holdExpiresAt: null },
      tx,
    );
    if (!updated) throw conflict(t('payment.cannotSubmit'));

    const submission = await paymentModel.create(
      {
        appointmentId: a.id,
        customerId: customer.id,
        transactionRef: transactionRef.trim(),
        proofPath: file?.relativePath ?? null,
        proofMime: file?.mime ?? null,
        proofSize: file?.size ?? null,
      },
      tx,
    );
    await appointmentModel.addEvent(a.id, 'payment_submitted', customer.id, { transactionRef }, tx);
    await notifications.queueSms(tx, {
      to: customer.phone,
      kind: 'payment_submitted',
      body: notifications.message('paymentSubmitted', { ref: a.reference }),
      userId: customer.id,
      appointmentId: a.id,
    });
    return submission;
  });
}

/** Platform admin: the money arrived in the Whish account → confirm the appointment. */
export async function confirmPayment(admin, submissionId, ip) {
  assertPlatformAdmin(admin);
  return transaction(async (tx) => {
    const submission = await paymentModel.transition(
      Number(submissionId),
      'pending',
      { status: 'confirmed', reviewedById: admin.id, reviewedAt: new Date() },
      tx,
    );
    if (!submission) throw conflict(t('payment.alreadyReviewed'));

    const now = new Date();
    const appointment = await appointmentModel.transition(
      submission.appointmentId,
      { from: ['held'], paymentFrom: ['awaiting_verification'] },
      { status: 'confirmed', paymentStatus: 'confirmed', paymentConfirmedById: admin.id, paymentConfirmedAt: now, confirmedAt: now },
      tx,
    );
    if (!appointment) {
      // The company cancelled the booking while its payment was being checked: the money did
      // arrive, so the platform owes it back.
      const owed = await appointmentModel.transition(
        submission.appointmentId,
        { from: ['cancelled'], paymentFrom: ['awaiting_verification'] },
        { paymentStatus: 'refund_due', paymentConfirmedById: admin.id, paymentConfirmedAt: now },
        tx,
      );
      if (!owed) throw conflict(t('payment.noLongerAwaiting'));
      await appointmentModel.addEvent(owed.id, 'payment_confirmed', admin.id, { submissionId: submission.id, refundDue: true }, tx);
      await audit.log(tx, { actor: admin, action: 'payment.confirm', entityType: 'payment_submission', entityId: submission.id, businessId: owed.businessId, after: { reference: owed.reference, refundDue: true }, ip });
      return owed;
    }

    await appointmentModel.addEvent(appointment.id, 'payment_confirmed', admin.id, { submissionId: submission.id }, tx);
    await audit.log(tx, {
      actor: admin,
      action: 'payment.confirm',
      entityType: 'payment_submission',
      entityId: submission.id,
      businessId: appointment.businessId,
      after: { reference: appointment.reference, amount: appointment.amountDue, currency: appointment.currency },
      ip,
    });

    const detail = await appointmentModel.findDetailById(appointment.id, tx);
    await notifications.asRecipient(detail.customerLanguage, () => notifications.notifyCustomer(tx, {
      userId: appointment.customerId,
      phone: detail.customerPhone,
      kind: 'appointment_confirmed',
      title: t('appointment.confirmedTitle'),
      body: notifications.message('appointmentConfirmed', {
        ref: appointment.reference,
        branch: detail.branchName,
        date: formatDate(appointment.localDate, detail.timezone),
        time: hhmm(appointment.localTime),
        link: notifications.absoluteUrl(`/me/appointments/${appointment.reference}`),
      }),
      link: notifications.absoluteUrl(`/me/appointments/${appointment.reference}`),
      appointmentId: appointment.id,
    }));
    return appointment; // the reminder is sent later by the job sweep
  });
}

/** Platform admin: the money did not arrive (or is wrong) → cancel and free the slot. */
export async function rejectPayment(admin, submissionId, reason, ip) {
  assertPlatformAdmin(admin);
  return transaction(async (tx) => {
    const submission = await paymentModel.transition(
      Number(submissionId),
      'pending',
      { status: 'rejected', reviewedById: admin.id, reviewedAt: new Date(), reviewNote: reason },
      tx,
    );
    if (!submission) throw conflict(t('payment.alreadyReviewed'));

    const appointment = await appointmentModel.transition(
      submission.appointmentId,
      { from: ['held'], paymentFrom: ['awaiting_verification'] },
      {
        status: 'cancelled',
        paymentStatus: 'rejected',
        cancelReason: `${t('appointment.reasonPaymentRejected')}: ${reason}`,
        cancelledAt: new Date(),
        cancelledById: admin.id,
      },
      tx,
    );
    // Already cancelled by the company meanwhile: only the payment status changes.
    const current = appointment
      ?? (await appointmentModel.transition(submission.appointmentId, { from: ['cancelled'], paymentFrom: ['awaiting_verification'] }, { paymentStatus: 'rejected' }, tx))
      ?? (await appointmentModel.findById(submission.appointmentId, tx));
    if (appointment) await slotModel.release(appointment.slotId, tx);

    await appointmentModel.addEvent(current.id, 'payment_rejected', admin.id, { reason }, tx);
    await audit.log(tx, {
      actor: admin,
      action: 'payment.reject',
      entityType: 'payment_submission',
      entityId: submission.id,
      businessId: current.businessId,
      after: { reference: current.reference, reason },
      ip,
    });
    if (appointment) {
      const detail = await appointmentModel.findDetailById(current.id, tx);
      await notifications.asRecipient(detail.customerLanguage, () => notifications.notifyCustomer(tx, {
        userId: current.customerId,
        phone: detail.customerPhone,
        kind: 'payment_rejected',
        title: t('payment.statusLabels.rejected'),
        body: notifications.message('paymentRejected', { ref: current.reference, reason }),
        link: notifications.absoluteUrl(`/me/appointments/${current.reference}`),
        appointmentId: current.id,
      }));
    }
    return current;
  });
}

/** Admin: paid bookings that were cancelled (the whole amount goes back), and recent refunds. */
export async function refundQueue() {
  const [due, done] = await Promise.all([
    appointmentModel.listRefunds(['refund_due'], 200),
    appointmentModel.listRefunds(['refunded'], 30),
  ]);
  return { due, done };
}

/** Admin sent the money back through Whish: record the transfer number and tell the customer. */
export async function markRefunded(admin, appointmentId, refundRef, ip) {
  assertPlatformAdmin(admin);
  return transaction(async (tx) => {
    const refunded = await appointmentModel.transition(
      Number(appointmentId),
      { from: ['cancelled'], paymentFrom: ['refund_due'] },
      { paymentStatus: 'refunded', refundRef: refundRef.trim(), refundedById: admin.id, refundedAt: new Date() },
      tx,
    );
    if (!refunded) throw conflict(t('payment.alreadyReviewed'));
    await appointmentModel.addEvent(refunded.id, 'refunded', admin.id, { refundRef }, tx);
    await audit.log(tx, { actor: admin, action: 'payment.refund', entityType: 'appointment', entityId: refunded.id, businessId: refunded.businessId, after: { reference: refunded.reference, amount: refunded.amountDue, refundRef }, ip });
    const detail = await appointmentModel.findDetailById(refunded.id, tx);
    await notifications.asRecipient(detail.customerLanguage, () => notifications.notifyCustomer(tx, {
      userId: refunded.customerId,
      phone: detail.customerPhone,
      kind: 'refund_sent',
      title: t('payment.statusLabels.refunded'),
      body: notifications.message('refundSent', { ref: refunded.reference, amount: formatMoney(refunded.amountDue, refunded.currency), refundRef }),
      link: notifications.absoluteUrl(`/me/appointments/${refunded.reference}`),
      appointmentId: refunded.id,
    }));
    return refunded;
  });
}

export async function adminQueue() {
  return paymentModel.listForAdmin({ statuses: ['pending'] });
}

export async function adminHistory() {
  return paymentModel.listForAdmin({ statuses: ['confirmed', 'rejected'], limit: 200 });
}

/**
 * Proof files are private: only the platform admin (who verifies) and the customer who
 * uploaded it may open them.
 */
export async function proofFile(user, submissionId) {
  const submission = await paymentModel.findById(Number(submissionId));
  if (!submission?.proofPath) throw notFound();
  const allowed = user.role === 'platform_admin' || submission.customerId === user.id;
  if (!allowed) throw notFound();
  const absolute = path.resolve(env.UPLOAD_DIR, submission.proofPath);
  if (!absolute.startsWith(path.resolve(env.UPLOAD_DIR))) throw notFound();
  await fs.access(absolute).catch(() => {
    throw notFound();
  });
  return { absolute, mime: submission.proofMime };
}
