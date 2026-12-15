// Booking a date, step by step (the stepper at the top of each page shows where the customer is):
//   1. Service        GET  /book/:slug                   choose a service (skipped when there is only one)
//   2. Date and time  GET  /book/:slug/:serviceId        choose a day, then a free time (+ an optional note)
//                     POST /book/:slug/:serviceId        holds the time (phone login first) → step 3
//   3. Pay            GET  /me/appointments/:ref/pay     (customer.controller payPage)
// The price is the service's price + the platform fee; the times come from the service's department.
import * as branchModel from '../models/branch.model.js';
import * as availability from '../services/availability.service.js';
import * as appointments from '../services/appointment.service.js';
import * as catalog from '../services/catalog.service.js';
import * as settings from '../services/settings.service.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import { SERVICE_CURRENCY } from '../config/constants.js';
import { isFree, formatMoney, moneyInText } from '../utils/money.js';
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

/** The booking steps for the stepper partial: 1 service, 2 date and time, 3 pay. */
export function bookingSteps(current, { serviceHref = null, slotHref = null } = {}) {
  return [
    { n: 1, label: t('book.stepService'), href: current > 1 ? serviceHref : null },
    { n: 2, label: t('book.stepTime'), href: current > 2 ? slotHref : null },
    { n: 3, label: t('book.stepPay'), href: null },
  ].map((step) => ({ ...step, state: step.n < current ? 'done' : step.n === current ? 'current' : 'next' }));
}

/** Step 1: choose a service (skipped when the company has only one). */
export async function chooseService(req, res) {
  const { business, branch } = await loadCompany(req.params.slug);
  if (req.params.slug !== business.slug) return res.redirect(301, `/book/${business.slug}`);
  const services = await catalog.listForCustomers(business.id);
  if (services.length === 1) return res.redirect(`/book/${business.slug}/${services[0].id}`);
  if (!services.length) {
    req.flash('info', t('services.noneToBook'));
    return res.redirect(`/${business.slug}`);
  }
  const groups = catalog.groupByDepartment(
    services.map((s) => ({ ...s, total: formatMoney(s.price.total, SERVICE_CURRENCY) })),
  );
  res.render('pages/customer/book-service', {
    title: t('book.chooseServiceTitle'),
    business,
    branch,
    logo: mediaUrl(business.logoPath),
    groups,
    showDepartments: groups.length > 1,
    steps: bookingSteps(1),
    platformFee: Number(services[0].price.platformFee) > 0 ? moneyInText(services[0].price.platformFee, SERVICE_CURRENCY) : null,
  });
}

/** The service and its department, checked to belong to this company and to be bookable now. */
async function loadService(slug, serviceId) {
  const company = await loadCompany(slug);
  const found = await appointments.loadBookableService(serviceId);
  if (found.service.businessId !== company.business.id) throw notFound();
  return { ...company, ...found };
}

/** Step 2: dates as chips, then the free times of the selected date. */
export async function chooseSlot(req, res) {
  const { business, branch, department, service } = await loadService(req.params.slug, req.params.serviceId);
  const { date, slot: chosenSlot } = parse(v.slotQuery, req.query);
  const [dates, others, fee] = await Promise.all([
    availability.bookableDates(department, branch),
    catalog.listForCustomers(business.id),
    settings.platformFee(),
  ]);
  const selectedDate = dates.find((d) => d.date === date)?.date ?? dates[0]?.date ?? null;
  const slots = selectedDate ? await availability.bookableSlots(department, branch, selectedDate) : [];
  const price = settings.priceOf(service.price, fee);
  res.render('pages/customer/book-slot', {
    title: `${service.name} · ${t('book.timeTitle')}`,
    business,
    branch,
    logo: mediaUrl(business.logoPath),
    department,
    service,
    hasManyServices: others.length > 1,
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
function slotStepUrl(slug, serviceId, { date, slotId } = {}) {
  const back = new URLSearchParams();
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) back.set('date', date);
  if (/^[1-9]\d{0,9}$/.test(String(slotId ?? ''))) back.set('slot', String(slotId));
  return `/book/${encodeURIComponent(slug)}/${serviceId}${back.size ? `?${back}` : ''}`;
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
  const target = slotStepUrl(req.params.slug, req.params.serviceId, { date: req.body?.date, slotId: req.body?.slotId });
  if (Number.isInteger(slotId) && slotId > 0 && /^\d{1,9}$/.test(String(req.params.serviceId))) {
    req.session.pendingBooking = {
      slug: String(req.params.slug).toLowerCase().slice(0, 80),
      serviceId: Number(req.params.serviceId),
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
 * meanwhile, the customer goes back to step 2 of the same service with the reason.
 */
export async function resumePendingBooking(req, customer) {
  const pending = req.session.pendingBooking;
  if (!pending) return null;
  delete req.session.pendingBooking;
  if (Date.now() - Number(pending.at) > PENDING_BOOKING_MS) return null;
  const back = slotStepUrl(pending.slug, pending.serviceId, { date: pending.date });
  try {
    const { service } = await loadService(pending.slug, pending.serviceId);
    const appointment = await appointments.hold(customer, service.id, { slotId: pending.slotId, note: pending.note || undefined });
    if (appointment.status === 'held') return `/me/appointments/${appointment.reference}/pay`;
    req.flash('success', t('appointment.confirmedTitle'));
    return `/me/appointments/${appointment.reference}`;
  } catch (err) {
    if (!err.status || err.status >= 500) throw err;
    req.flash('error', err.status === 404 ? t('book.choiceGone') : err.message);
    return err.status === 404 ? `/book/${encodeURIComponent(pending.slug)}` : back;
  }
}

/** End of step 2: hold the time, then step 3 (pay). A free booking is confirmed at once. */
export async function hold(req, res) {
  const { service } = await loadService(req.params.slug, req.params.serviceId);
  const data = parse(v.hold, req.body);
  const appointment = await appointments.hold(req.user, service.id, data);
  if (appointment.status === 'held') return res.redirect(`/me/appointments/${appointment.reference}/pay`);
  req.flash('success', t('appointment.confirmedTitle'));
  res.redirect(`/me/appointments/${appointment.reference}`);
}
