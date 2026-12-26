// Booking a consultation, step by step (the stepper at the top of each page shows where the customer is):
//   1. Department     GET  /book/:slug                   choose a department (skipped when there is only one)
//   2. Date and time  GET  /book/:slug/:departmentId     choose a day, then a free time (+ an optional note)
//                     POST /book/:slug/:departmentId     holds the time (phone login first) → step 3
//   3. Pay            GET  /me/appointments/:ref/pay     cash at the clinic or a Whish transfer (customer.controller)
// The price is the department's consultation price. Customers never pick a service: the doctor
// offers services afterwards (offer.service).
import * as branchModel from '../models/branch.model.js';
import * as departmentModel from '../models/department.model.js';
import * as serviceModel from '../models/service.model.js';
import * as availability from '../services/availability.service.js';
import * as appointments from '../services/appointment.service.js';
import * as settings from '../services/settings.service.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import { SERVICE_CURRENCY } from '../config/constants.js';
import { isFree, formatMoney } from '../utils/money.js';
import { forbidden, notFound } from '../utils/errors.js';
import { wantsJson } from '../utils/http.js';
import { mediaUrl } from '../middleware/media.js';
import { t } from '../locales/index.js';

/** The live company behind /book/:slug. Old links used the place's own name: they still resolve. */
async function loadCompany(slug) {
  const name = String(slug).toLowerCase();
  const found = (await branchModel.findLiveSite(name)) ?? (await branchModel.findPublicBySlug(name));
  if (!found) throw notFound();
  return found;
}

/** The booking steps for the stepper partial: 1 department, 2 date and time, 3 pay. */
export function bookingSteps(current, { serviceHref = null, slotHref = null } = {}) {
  return [
    { n: 1, label: t('book.stepDepartment'), href: current > 1 ? serviceHref : null },
    { n: 2, label: t('book.stepTime'), href: current > 2 ? slotHref : null },
    { n: 3, label: t('book.stepPay'), href: null },
  ].map((step) => ({ ...step, state: step.n < current ? 'done' : step.n === current ? 'current' : 'next' }));
}

/** The company's active departments, each with what its consultation costs. */
async function bookableDepartments(businessId) {
  const list = await departmentModel.listByBusiness(businessId, { activeOnly: true });
  return list.map((d) => ({ ...d, total: formatMoney(d.consultationPrice, SERVICE_CURRENCY), free: isFree(d.consultationPrice) }));
}

/** Step 1: choose a department (skipped when the company has only one). */
export async function chooseService(req, res) {
  const { business, branch } = await loadCompany(req.params.slug);
  if (req.params.slug !== business.slug) return res.redirect(301, `/book/${business.slug}`);
  const departments = await bookableDepartments(business.id);
  if (departments.length === 1) return res.redirect(`/book/${business.slug}/${departments[0].id}`);
  if (!departments.length) {
    req.flash('info', t('services.noneToBook'));
    return res.redirect(`/${business.slug}`);
  }
  res.render('pages/customer/book-department', {
    title: t('book.chooseDepartmentTitle'),
    business,
    branch,
    logo: mediaUrl(business.logoPath),
    departments,
    steps: bookingSteps(1),
  });
}

/** The department, checked to belong to this company and to be bookable now. */
async function loadDepartment(slug, departmentId) {
  const company = await loadCompany(slug);
  const found = await appointments.loadBookableDepartment(departmentId);
  if (found.department.businessId !== company.business.id) throw notFound();
  return { ...company, ...found };
}

/** Step 2: dates as chips, then the free times of the selected date. */
export async function chooseSlot(req, res) {
  let found;
  try {
    found = await loadDepartment(req.params.slug, req.params.departmentId);
  } catch (err) {
    // Links from before the change pointed at a service: send them to its department.
    const service = err.status === 404 ? await serviceModel.findById(Number(req.params.departmentId)) : null;
    const company = service ? await loadCompany(req.params.slug).catch(() => null) : null;
    if (service && company && service.businessId === company.business.id) return res.redirect(301, `/book/${company.business.slug}/${service.departmentId}`);
    throw err;
  }
  const { business, branch, department } = found;
  const { date, slot: chosenSlot } = parse(v.slotQuery, req.query);
  const [dates, others, fee] = await Promise.all([
    availability.bookableDates(department, branch),
    departmentModel.listByBusiness(business.id, { activeOnly: true }),
    settings.platformFee(),
  ]);
  const selectedDate = dates.find((d) => d.date === date)?.date ?? dates[0]?.date ?? null;
  const slots = selectedDate ? await availability.bookableSlots(department, branch, selectedDate) : [];
  const price = settings.priceOf(department.consultationPrice, fee);
  res.render('pages/customer/book-slot', {
    title: `${department.name} · ${t('book.timeTitle')}`,
    business,
    branch,
    logo: mediaUrl(business.logoPath),
    department,
    hasManyDepartments: others.length > 1,
    steps: bookingSteps(2, { serviceHref: others.length > 1 ? `/book/${business.slug}` : null }),
    dates,
    selectedDate,
    slots,
    chosenSlot: slots.some((s) => s.id === chosenSlot) ? chosenSlot : null,
    free: isFree(price.total),
    total: formatMoney(price.total, SERVICE_CURRENCY),
    price,
    holdMinutes: await settings.holdMinutesFor(branch),
  });
}

/** How long a visitor's chosen time waits for them to finish the phone login. */
const PENDING_BOOKING_MS = 60 * 60_000;

/** Step 2 again, with the day and time chosen still selected. */
function slotStepUrl(slug, departmentId, { date, slotId } = {}) {
  const back = new URLSearchParams();
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) back.set('date', date);
  if (/^[1-9]\d{0,9}$/.test(String(slotId ?? ''))) back.set('slot', String(slotId));
  return `/book/${encodeURIComponent(slug)}/${departmentId}${back.size ? `?${back}` : ''}`;
}

/**
 * Holding a time needs a customer account. A visitor's choice (time + note) is kept in the session
 * and sent to the phone login; once signed in, the time is held for them and they land on the pay
 * step (resumePendingBooking), without choosing it again.
 */
export function requireCustomerToBook(req, res, next) {
  if (req.user?.role === 'customer' && req.user.name) return next();
  if (req.user && req.user.role !== 'customer') return next(forbidden());
  if (wantsJson(req)) return next(forbidden());
  const slotId = Number(req.body?.slotId);
  const target = slotStepUrl(req.params.slug, req.params.departmentId, { date: req.body?.date, slotId: req.body?.slotId });
  if (Number.isInteger(slotId) && slotId > 0 && /^\d{1,9}$/.test(String(req.params.departmentId))) {
    req.session.pendingBooking = {
      slug: String(req.params.slug).toLowerCase().slice(0, 80),
      departmentId: Number(req.params.departmentId),
      slotId,
      note: String(req.body?.note ?? '').trim().slice(0, 500),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date ?? '')) ? req.body.date : null,
      at: Date.now(),
    };
  }
  // A customer without a name yet (first login interrupted) finishes the welcome step first.
  if (req.user) return res.redirect(`/welcome?next=${encodeURIComponent(target)}`);
  req.flash('info', t('book.loginToContinue'));
  res.redirect(`/login?next=${encodeURIComponent(target)}`);
}

/**
 * After the phone login (and the name on a first visit): holds the time the visitor chose before
 * signing in. Returns where to go next, or null when nothing was waiting. When the time was taken
 * meanwhile, the customer goes back to step 2 of the same department with the reason.
 */
export async function resumePendingBooking(req, customer) {
  const pending = req.session.pendingBooking;
  if (!pending) return null;
  delete req.session.pendingBooking;
  if (Date.now() - Number(pending.at) > PENDING_BOOKING_MS) return null;
  if (!pending.departmentId) return null; // chosen before the change to departments
  const back = slotStepUrl(pending.slug, pending.departmentId, { date: pending.date });
  try {
    const { department } = await loadDepartment(pending.slug, pending.departmentId);
    const appointment = await appointments.hold(customer, department.id, { slotId: pending.slotId, note: pending.note || undefined });
    return afterHold(req, appointment);
  } catch (err) {
    if (!err.status || err.status >= 500) throw err;
    req.flash('error', err.status === 404 ? t('book.choiceGone') : err.message);
    return err.status === 404 ? `/book/${encodeURIComponent(pending.slug)}` : back;
  }
}

/** Where a new booking goes next: step 3 (pay), or — nothing to pay — straight to the clinic. */
function afterHold(req, appointment) {
  if (appointment.status === 'held') return `/me/appointments/${appointment.reference}/pay`;
  req.flash('success', t(appointment.status === 'confirmed' ? 'appointment.confirmedTitle' : 'appointment.sentToClinic'));
  return `/me/appointments/${appointment.reference}`;
}

/** End of step 2: hold the time, then step 3 (pay). */
export async function hold(req, res) {
  const { department } = await loadDepartment(req.params.slug, req.params.departmentId);
  const data = parse(v.hold, req.body);
  const appointment = await appointments.hold(req.user, department.id, data);
  res.redirect(afterHold(req, appointment));
}
