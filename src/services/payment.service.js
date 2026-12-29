// Paying for a booking online through the Whish Pay gateway (the other way is cash at the clinic,
// appointment.service chooseCash, which the platform never checks).
//
// • The money goes to the PLATFORM's Whish merchant account; the admin settles each company's
//   share minus the commission later (settlement report).
// • "Pay with Whish" creates a payment attempt (a `payments` row with a new external id) and shows
//   Whish's payment page INSIDE the pay page (a frame; the patient never leaves the site). The page
//   asks /pay/status until the answer comes. When Whish sends the frame back to the site (/pay/done),
//   that page hands the whole window to /pay/return. The hold is stretched so the answer arrives in time.
// • A booking is paid ONLY when Whish's status API answers "success" (verify). Whish's callback, the
//   patient coming back to the site and the job sweep are three ways of asking; none is proof alone.
// • Paid, a consultation goes to the clinic to accept (pending); a service the doctor offered is
//   confirmed. Paid after the hold ended or after the booking was cancelled: refund_due. Paid twice
//   (already paid another way): the attempt is marked 'duplicate' for the admin to refund.
// • A paid booking that is cancelled is refund_due: the admin sends the money back through Whish and
//   records the transfer number (markRefunded). Settlement counts only confirmed payments.
import crypto from 'node:crypto';
import { transaction } from '../config/db.js';
import { env } from '../config/env.js';
import { PAYMENT_LINK_TTL_MS } from '../config/constants.js';
import * as paymentModel from '../models/payment.model.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as notifications from './notification.service.js';
import * as audit from './audit.service.js';
import { notifyStep } from './appointment.service.js';
import { assertPlatformAdmin } from './access.service.js';
import { getPaymentProvider, mockPaymentProvider } from '../integrations/payment/index.js';
import { whishPaymentProvider } from '../integrations/payment/whish.provider.js';
import { formatMoney } from '../utils/money.js';
import { logger } from '../utils/logger.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

// The hold is stretched so a payment made on Whish's page is answered before the time is released.
// An attempt nobody answered for an hour has failed (its link died long ago).
const LINK_TTL_MS = PAYMENT_LINK_TTL_MS;
const HOLD_GRACE_MS = 15 * 60_000;
const GIVE_UP_MS = 60 * 60_000;

const providers = { whish: whishPaymentProvider, mock: mockPaymentProvider };
const providerOf = (payment) => providers[payment.provider] ?? getPaymentProvider();

/** Unique across databases (local, preview, live share one sandbox account) and never reused. */
const newExternalId = () => Date.now() * 1000 + crypto.randomInt(1000);

/** The secret part of a callback URL: Whish echoes our query string back unchanged. */
export function callbackToken(externalId) {
  return crypto.createHmac('sha256', env.SESSION_SECRET).update(`whish-callback:${externalId}`).digest('hex').slice(0, 40);
}

export function validCallbackToken(externalId, token) {
  const expected = Buffer.from(callbackToken(externalId));
  const given = Buffer.from(String(token ?? ''));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const callbackUrl = (externalId, result) =>
  notifications.absoluteUrl(`/webhooks/payment/whish?ref=${externalId}&token=${callbackToken(externalId)}&result=${result}`);
// Public: loaded inside the frame, where the session cookie may not be sent (a cross-site redirect).
const returnUrl = (reference, externalId, result) =>
  notifications.absoluteUrl(`/pay/done?ref=${reference}&pid=${externalId}&result=${result}`);

const inProgress = (payment) => payment && payment.status === 'pending' && Date.now() - new Date(payment.createdAt).getTime() < LINK_TTL_MS;

/** Everything the pay step shows: the price, the hold, the gateway, a try still in progress. */
export async function checkout(detail) {
  const a = detail.appointment;
  const provider = getPaymentProvider();
  const pending = await paymentModel.latestPending(a.id);
  return {
    amount: formatMoney(a.amountDue, a.currency),
    priceLabel: t(a.offerId ? 'price.procedure' : 'price.consultation'),
    reference: a.reference,
    holdExpiresAt: a.holdExpiresAt,
    gateway: gatewayInfo(),
    retryAt: inProgress(pending) ? new Date(new Date(pending.createdAt).getTime() + LINK_TTL_MS) : null,
    // A try still open: the page shows its Whish frame again (a reload, or back from another page).
    open: inProgress(pending) && pending.collectUrl ? { url: pending.collectUrl, pid: String(pending.externalId) } : null,
  };
}

async function payableDetail(customer, reference) {
  const detail = await appointmentModel.findDetailByReference(String(reference));
  if (!detail || detail.appointment.customerId !== customer.id) throw notFound();
  return detail;
}

/**
 * "Pay with Whish": a new attempt at the gateway. Returns { url } (Whish's page) or { paid: true }
 * when an earlier attempt turns out to have succeeded.
 */
export async function startOnlinePayment(customer, reference) {
  const { appointment: a } = await payableDetail(customer, reference);
  if (a.status !== 'held' || a.paymentStatus !== 'unpaid') throw badRequest(t('payment.cannotPay'));
  if (a.holdExpiresAt && new Date(a.holdExpiresAt) <= new Date()) throw badRequest(t('appointment.holdExpired'));
  const provider = getPaymentProvider();
  if (!provider.configured()) throw badRequest(t('payment.gatewayUnavailable'));

  // An earlier try may have been paid meanwhile, or still be open on Whish's page.
  const earlier = await paymentModel.latestPending(a.id);
  if (earlier) {
    const status = await verify(earlier);
    if (status === 'success') return { paid: true };
    if (status === 'pending' && inProgress(earlier)) {
      if (earlier.collectUrl) return { url: earlier.collectUrl, externalId: earlier.externalId, holdExpiresAt: a.holdExpiresAt };
      throw badRequest(t('payment.inProgress'));
    }
  }

  const externalId = newExternalId();
  let holdExpiresAt = a.holdExpiresAt;
  const payment = await transaction(async (tx) => {
    const until = new Date(Date.now() + HOLD_GRACE_MS);
    if (a.holdExpiresAt && new Date(a.holdExpiresAt) < until) {
      holdExpiresAt = until;
      const held = await appointmentModel.transition(a.id, { from: ['held'], paymentFrom: ['unpaid'] }, { holdExpiresAt: until }, tx);
      if (!held) throw conflict(t('payment.cannotPay'));
    }
    const row = await paymentModel.create(
      { appointmentId: a.id, customerId: customer.id, provider: provider.id, externalId, amount: a.amountDue, currency: a.currency },
      tx,
    );
    await appointmentModel.addEvent(a.id, 'payment_started', customer.id, { externalId, provider: provider.id }, tx);
    return row;
  });

  try {
    const { url } = await provider.createPayment({
      externalId,
      amount: a.amountDue,
      currency: a.currency,
      invoice: `${env.APP_NAME} ${a.reference}`,
      successCallbackUrl: callbackUrl(externalId, 'success'),
      failureCallbackUrl: callbackUrl(externalId, 'failure'),
      successRedirectUrl: returnUrl(a.reference, externalId, 'success'),
      failureRedirectUrl: returnUrl(a.reference, externalId, 'failure'),
    });
    await paymentModel.update(payment.id, { collectUrl: url });
    return { url, externalId, holdExpiresAt };
  } catch (err) {
    logger.warn(`Payment ${externalId} could not start: ${err.message}`);
    await paymentModel.resolve(payment.id, 'failed', { lastError: String(err.message).slice(0, 255) });
    throw badRequest(t('payment.gatewayError'));
  }
}

/**
 * Asks the gateway about one attempt and applies the answer (idempotent: safe from the callback,
 * the return page and the job at the same time). Returns 'success' | 'failed' | 'pending'.
 */
export async function verify(payment) {
  if (payment.status !== 'pending') return payment.status;
  let answer;
  try {
    answer = await providerOf(payment).paymentStatus({ externalId: payment.externalId, currency: payment.currency });
  } catch (err) {
    await paymentModel.update(payment.id, { checkedAt: new Date(), lastError: String(err.message).slice(0, 255) });
    return 'pending';
  }
  const seen = { gatewayStatus: answer.raw, payerPhone: answer.payerPhone, checkedAt: new Date() };
  if (answer.status === 'success') return applySuccess(payment, seen);
  if (answer.status === 'failed' || Date.now() - new Date(payment.createdAt).getTime() > GIVE_UP_MS) {
    const done = await paymentModel.resolve(payment.id, 'failed', seen);
    return done ? 'failed' : (await paymentModel.findById(payment.id)).status;
  }
  await paymentModel.update(payment.id, seen);
  return 'pending';
}

async function applySuccess(payment, seen) {
  return transaction(async (tx) => {
    const resolved = await paymentModel.resolve(payment.id, 'success', seen, tx);
    if (!resolved) return (await paymentModel.findById(payment.id, tx)).status; // answered already
    const now = new Date();
    const current = await appointmentModel.findByIdForUpdate(payment.appointmentId, tx);
    const proof = { externalId: payment.externalId, provider: payment.provider };

    if (current.status === 'held' && current.paymentStatus === 'unpaid') {
      // A consultation now waits for the clinic; a service the doctor offered is booked.
      const next = current.offerId ? 'confirmed' : 'pending';
      const appointment = await appointmentModel.transition(
        current.id,
        { from: ['held'], paymentFrom: ['unpaid'] },
        { status: next, paymentStatus: 'confirmed', paymentMethod: 'online', paymentConfirmedAt: now, holdExpiresAt: null, confirmedAt: next === 'confirmed' ? now : null },
        tx,
      );
      await appointmentModel.addEvent(appointment.id, 'payment_confirmed', null, proof, tx);
      const detail = await appointmentModel.findDetailById(appointment.id, tx);
      await notifyStep(tx, appointment, { phone: detail.customerPhone, language: detail.customerLanguage, branchName: detail.branchName, timezone: detail.timezone });
      return 'success';
    }

    if (['expired', 'cancelled'].includes(current.status) && current.paymentStatus === 'unpaid') {
      // Paid after the time was released (or the booking cancelled): the platform owes it back.
      await appointmentModel.transition(current.id, { from: [current.status], paymentFrom: ['unpaid'] }, { paymentStatus: 'refund_due', paymentMethod: 'online', paymentConfirmedAt: now }, tx);
      await paymentModel.update(payment.id, { note: 'late' }, tx);
      await appointmentModel.addEvent(current.id, 'payment_late', null, proof, tx);
      const detail = await appointmentModel.findDetailById(current.id, tx);
      await notifications.asRecipient(detail.customerLanguage, () => notifications.queueSms(tx, {
        to: detail.customerPhone,
        kind: 'payment_submitted',
        body: notifications.message('paymentLate', { ref: current.reference }),
        userId: current.customerId,
        appointmentId: current.id,
      }));
      return 'success';
    }

    // Already paid (another attempt, or cash chosen meanwhile): the admin refunds this one.
    await paymentModel.update(payment.id, { note: 'duplicate' }, tx);
    await appointmentModel.addEvent(current.id, 'payment_duplicate', null, proof, tx);
    return 'success';
  });
}

/** Whish's server-to-server callback: only a reason to ask the status API. */
export async function handleCallback(externalId, token) {
  if (!validCallbackToken(externalId, token)) throw notFound();
  const payment = await paymentModel.findByExternalId(externalId);
  if (!payment) throw notFound();
  return verify(payment);
}

/** The patient is back from Whish's page (or pressed "check again"): ask, then say what happened. */
export async function checkForCustomer(customer, reference, externalId = null, { minGapMs = 0 } = {}) {
  const { appointment: a } = await payableDetail(customer, reference);
  const payment = externalId ? await paymentModel.findByExternalId(externalId) : await paymentModel.latestPending(a.id);
  if (externalId && (!payment || payment.appointmentId !== a.id)) throw notFound();
  if (!payment) {
    // Nothing waiting at Whish: the booking says whether it was paid.
    const after = await appointmentModel.findById(a.id);
    return { status: after.paymentStatus === 'confirmed' ? 'success' : 'none', appointment: after };
  }
  // The pay page asks every few seconds: Whish's status API is asked at most once per minGapMs.
  const recent = minGapMs && payment.status === 'pending' && payment.checkedAt && Date.now() - new Date(payment.checkedAt).getTime() < minGapMs;
  const status = recent ? 'pending' : await verify(payment);
  return { status, appointment: await appointmentModel.findById(a.id) };
}

/** Job sweep: attempts whose callback never came (Whish sends it once, never for expired links). */
export async function checkPendingPayments() {
  const due = await paymentModel.dueForCheck({ olderThan: new Date(Date.now() - 60_000), everyMs: 60_000, limit: 20 });
  let settled = 0;
  for (const payment of due) if ((await verify(payment)) !== 'pending') settled += 1;
  return settled;
}

/** Admin: paid bookings that were cancelled or paid too late (the whole amount goes back), and recent refunds. */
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
      { from: ['cancelled', 'expired'], paymentFrom: ['refund_due'] },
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

/** The gateway in use: { label, ready (credentials set), test (local stand-in) }. */
export function gatewayInfo() {
  const provider = getPaymentProvider();
  return { label: provider.label(), ready: provider.configured(), test: provider.id === 'mock' };
}

/** Admin: the online payments of the last 30 days, and the gateway in use. */
export async function adminList(admin) {
  assertPlatformAdmin(admin);
  const rows = await paymentModel.listForAdmin({ statuses: ['pending', 'success', 'failed'], since: new Date(Date.now() - 30 * 86400_000) });
  return { rows, gateway: gatewayInfo() };
}
