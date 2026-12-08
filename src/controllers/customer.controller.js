// "My area": appointments, the pay step, payment submission, notes, reviews, reschedule.
import * as departmentModel from '../models/department.model.js';
import * as appointments from '../services/appointment.service.js';
import * as payments from '../services/payment.service.js';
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
import { t } from '../locales/ar.js';

export async function dashboard(req, res) {
  const list = await appointments.listForCustomer(req.user);
  res.render('pages/customer/me', {
    title: t('me.title'),
    upcoming: list.upcoming,
    past: list.past.slice(0, 20),
  });
}

/** Waiting for the customer's transfer: the booking's next step is the pay page. */
const awaitingTransfer = (a) => a.status === 'held' && a.paymentStatus === 'unpaid';

export async function appointmentPage(req, res) {
  const view = await appointments.customerView(req.user, req.params.ref);
  const a = view.appointment;
  res.render('pages/customer/appointment', {
    title: `${t('appointment.detailsTitle')} ${a.reference}`,
    view,
    a,
    payHref: awaitingTransfer(a) ? `/me/appointments/${a.reference}/pay` : null,
    canCancel: ['held', 'confirmed'].includes(a.status),
    canReschedule: view.allowReschedule && ['held', 'confirmed'].includes(a.status),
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
  });
}

export async function cancel(req, res) {
  await appointments.cancelByCustomer(req.user, req.params.ref);
  req.flash('success', t('appointment.cancelled'));
  res.redirect(`/me/appointments/${req.params.ref}`);
}

export async function rescheduleForm(req, res) {
  const view = await appointments.customerView(req.user, req.params.ref);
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
  });
}

export async function reschedule(req, res) {
  const { slotId } = parse(v.reschedule, req.body);
  await appointments.reschedule(req.user, req.params.ref, slotId);
  req.flash('success', t('appointment.rescheduled'));
  res.redirect(`/me/appointments/${req.params.ref}`);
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
