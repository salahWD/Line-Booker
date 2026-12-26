// "My area": appointments, the pay step, payment submission, notes, reviews, reschedule.
import * as departmentModel from '../models/department.model.js';
import * as appointments from '../services/appointment.service.js';
import * as payments from '../services/payment.service.js';
import * as offers from '../services/offer.service.js';
import * as changeRequests from '../services/change-request.service.js';
import * as notes from '../services/note.service.js';
import * as reviews from '../services/review.service.js';
import * as availability from '../services/availability.service.js';
import { bookingSteps } from './booking.controller.js';
import { parse } from '../middleware/validate.js';
import { discardUpload } from '../middleware/upload.js';
import * as v from '../validators/customer.validators.js';
import { env } from '../config/env.js';
import { mediaUrl } from '../middleware/media.js';
import { firebaseWebConfig } from '../integrations/push/index.js';
import { t } from '../locales/index.js';

export async function dashboard(req, res) {
  const [list, openOffers] = await Promise.all([appointments.listForCustomer(req.user), offers.openForCustomer(req.user)]);
  res.render('pages/customer/me', {
    title: t('me.title'),
    upcoming: list.upcoming,
    past: list.past.slice(0, 20),
    openOffers,
    reminderMinutes: env.REMINDER_MINUTES_BEFORE,
  });
}

/** Waiting for the customer's transfer: the booking's next step is the pay page. */
const awaitingTransfer = (a) => a.status === 'held' && a.paymentStatus === 'unpaid';

/**
 * What the customer may do with a booking:
 *   not paid yet, or not accepted by the clinic yet → cancel / move at once;
 *   confirmed → ask the company;  payment being checked → wait.
 */
function changeRules(view) {
  const a = view.appointment;
  const pending = view.requests.find((r) => r.request.status === 'pending') ?? null;
  const future = new Date(a.startsAt) > new Date();
  const direct = awaitingTransfer(a) || a.status === 'pending';
  const viaRequest = a.status === 'confirmed' && future && !pending;
  return {
    pendingRequest: pending,
    // The latest decided request, shown until the next one (rejections carry the company's reason).
    lastDecision: pending ? null : (view.requests.find((r) => ['approved', 'rejected', 'expired'].includes(r.request.status)) ?? null),
    asksCompany: a.status === 'confirmed',
    canCancel: direct || viaRequest,
    canReschedule: view.allowReschedule && (direct || viaRequest),
    waitingForPayment: a.status === 'held' && a.paymentStatus === 'awaiting_verification',
  };
}

export async function appointmentPage(req, res) {
  const view = await appointments.customerView(req.user, req.params.ref);
  const a = view.appointment;
  res.render('pages/customer/appointment', {
    title: `${t('appointment.detailsTitle')} ${a.reference}`,
    view,
    a,
    payHref: awaitingTransfer(a) ? `/me/appointments/${a.reference}/pay` : null,
    ...changeRules(view),
    price: { servicePrice: a.servicePrice, platformFee: a.platformFee, total: a.amountDue },
    waitingForClinic: a.status === 'pending',
    canReview: a.status === 'completed' && !view.review,
    reminderMinutes: env.REMINDER_MINUTES_BEFORE,
    // Reminder push on this phone (Firebase web config is null in mock mode).
    push: { config: firebaseWebConfig(), vapidKey: env.FIREBASE_WEB_VAPID_KEY, sdkVersion: env.FIREBASE_WEB_SDK_VERSION },
  });
}

/** Step 3 of booking: the amount, the hold countdown and how to pay. */
export async function payPage(req, res) {
  const view = await appointments.customerView(req.user, req.params.ref);
  const a = view.appointment;
  if (!awaitingTransfer(a)) return res.redirect(`/me/appointments/${a.reference}`);
  res.render('pages/customer/pay', {
    title: t('book.payTitle'),
    view,
    a,
    logo: mediaUrl(view.businessLogo),
    checkout: await payments.checkout(view),
    steps: bookingSteps(3),
    maxUploadMb: env.MAX_UPLOAD_MB,
    acceptCash: view.acceptCash,
    reminderMinutes: env.REMINDER_MINUTES_BEFORE,
  });
}

/** Step 3, the other way to pay: cash at the clinic (the booking goes to the clinic at once). */
export async function chooseCash(req, res) {
  const appointment = await appointments.chooseCash(req.user, req.params.ref);
  req.flash('success', t(appointment.status === 'confirmed' ? 'appointment.confirmedTitle' : 'appointment.sentToClinic'));
  res.redirect(`/me/appointments/${req.params.ref}`);
}

/** Not paid yet: cancelled at once. Confirmed: a request the company decides. */
export async function cancel(req, res) {
  const view = await appointments.customerView(req.user, req.params.ref);
  if (view.appointment.status === 'confirmed') {
    const { reason } = parse(v.cancelRequest, req.body);
    await changeRequests.request(req.user, req.params.ref, { type: 'cancel', reason });
    req.flash('success', t('requests.sentCancel'));
  } else {
    await appointments.cancelByCustomer(req.user, req.params.ref);
    req.flash('success', t('appointment.cancelled'));
  }
  res.redirect(`/me/appointments/${req.params.ref}`);
}

export async function withdrawRequest(req, res) {
  await changeRequests.withdraw(req.user, req.params.ref, req.params.requestId);
  req.flash('success', t('requests.withdrawn'));
  res.redirect(`/me/appointments/${req.params.ref}`);
}

export async function rescheduleForm(req, res) {
  const view = await appointments.customerView(req.user, req.params.ref);
  const rules = changeRules(view);
  if (!rules.canReschedule) return res.redirect(`/me/appointments/${req.params.ref}`);
  const found = await departmentModel.findWithBranch(view.appointment.departmentId);
  const { date } = parse(v.dateQuery, req.query);
  const dates = await availability.bookableDates(found.department, found.branch);
  const selectedDate = dates.find((d) => d.date === date)?.date ?? dates[0]?.date ?? null;
  const slots = selectedDate ? await availability.bookableSlots(found.department, found.branch, selectedDate) : [];
  res.render('pages/customer/reschedule', {
    title: t('appointment.rescheduleTitle'),
    view,
    a: view.appointment,
    dates,
    selectedDate,
    slots: slots.filter((s) => s.id !== view.appointment.slotId),
    asksCompany: rules.asksCompany,
  });
}

/** Not paid yet: moved at once. Confirmed: a request (the new time is held for it). */
export async function reschedule(req, res) {
  const { slotId } = parse(v.reschedule, req.body);
  const view = await appointments.customerView(req.user, req.params.ref);
  if (view.appointment.status === 'confirmed') {
    const { reason } = parse(v.cancelRequest, req.body);
    await changeRequests.request(req.user, req.params.ref, { type: 'reschedule', slotId, reason });
    req.flash('success', t('requests.sentReschedule'));
  } else {
    await appointments.reschedule(req.user, req.params.ref, slotId);
    req.flash('success', t('appointment.rescheduled'));
  }
  res.redirect(`/me/appointments/${req.params.ref}`);
}

// ── The procedure the doctor set after a visit ───────────────────

export async function offerPage(req, res) {
  const view = await offers.customerView(req.user, req.params.offerId);
  let dates = [];
  let slots = [];
  let selectedDate = null;
  if (view.canBook) {
    const found = await departmentModel.findWithBranch(view.offer.departmentId);
    if (found?.department.isActive && found.businessLive) {
      const { date } = parse(v.dateQuery, req.query);
      dates = await availability.bookableDates(found.department, found.branch);
      selectedDate = dates.find((d) => d.date === date)?.date ?? dates[0]?.date ?? null;
      slots = selectedDate ? await availability.bookableSlots(found.department, found.branch, selectedDate) : [];
    }
  }
  res.render('pages/customer/offer', {
    title: view.offer.name,
    view,
    logo: mediaUrl(view.businessLogo),
    dates,
    selectedDate,
    slots,
  });
}

export async function bookOffer(req, res) {
  const data = parse(v.offerBook, req.body);
  const appointment = await offers.book(req.user, req.params.offerId, data);
  if (appointment.status === 'held') return res.redirect(`/me/appointments/${appointment.reference}/pay`);
  req.flash('success', t(appointment.status === 'confirmed' ? 'appointment.confirmedTitle' : 'appointment.sentToClinic'));
  res.redirect(`/me/appointments/${appointment.reference}`);
}

export async function declineOffer(req, res) {
  const { reason } = parse(v.offerDecline, req.body);
  await offers.decline(req.user, req.params.offerId, reason);
  req.flash('success', t('offers.declined'));
  res.redirect('/me');
}

/** "I transferred the money" (multipart form with optional proof file). */
export async function submitTransfer(req, res) {
  try {
    const data = parse(v.transfer, req.body);
    await payments.submitTransfer(req.user, req.params.ref, data, req.proof);
  } catch (err) {
    await discardUpload(req);
    throw err;
  }
  req.flash('success', t('payment.submitted'));
  res.redirect(`/me/appointments/${req.params.ref}`);
}

export async function proof(req, res) {
  const file = await payments.proofFile(req.user, req.params.id);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Disposition', 'inline');
  res.type(file.mime).sendFile(file.absolute);
}

export async function addNote(req, res) {
  const { body } = parse(v.note, req.body);
  const view = await appointments.customerView(req.user, req.params.ref);
  await notes.addCustomerNote(req.user, view.appointment.id, body);
  req.flash('success', t('notes.added'));
  res.redirect(`/me/appointments/${req.params.ref}#notes`);
}

export async function addReview(req, res) {
  const data = parse(v.review, req.body);
  await reviews.create(req.user, req.params.ref, data);
  req.flash('success', t('reviews.thanks'));
  res.redirect(`/me/appointments/${req.params.ref}`);
}
