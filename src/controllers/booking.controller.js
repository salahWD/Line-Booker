// Booking a service: company → service → day → time → hold → pay.
// The price is the service's price + the platform fee; the time comes from the service's line.
import * as branchModel from '../models/branch.model.js';
import * as availability from '../services/availability.service.js';
import * as appointments from '../services/appointment.service.js';
import * as catalog from '../services/catalog.service.js';
import * as settings from '../services/settings.service.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import { SERVICE_CURRENCY } from '../config/constants.js';
import { isFree, formatMoney, moneyInText } from '../utils/money.js';
import { notFound } from '../utils/errors.js';
import { t } from '../locales/ar.js';

/** The live company behind /book/:slug. Old links used the place's own name: they still resolve. */
async function loadCompany(slug) {
  const name = String(slug).toLowerCase();
  const found = (await branchModel.findLiveSite(name)) ?? (await branchModel.findPublicBySlug(name));
  if (!found) throw notFound();
  return found;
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
  res.render('pages/customer/book-service', {
    title: t('appointment.bookTitle'),
    business,
    branch,
    services: services.map((s) => ({ ...s, total: formatMoney(s.price.total, SERVICE_CURRENCY) })),
    platformFee: Number(services[0].price.platformFee) > 0 ? moneyInText(services[0].price.platformFee, SERVICE_CURRENCY) : null,
  });
}

/** The service and its line, checked to belong to this company and to be bookable now. */
async function loadService(slug, serviceId) {
  const company = await loadCompany(slug);
  const found = await appointments.loadBookableService(serviceId);
  if (found.service.businessId !== company.business.id) throw notFound();
  return { ...company, ...found };
}

/** Step 2: dates as chips, then the free times of the selected date. */
export async function chooseSlot(req, res) {
  const { business, branch, line, service } = await loadService(req.params.slug, req.params.serviceId);
  const { date } = parse(v.dateQuery, req.query);
  const [dates, others, fee] = await Promise.all([
    availability.bookableDates(line, branch),
    catalog.listForCustomers(business.id),
    settings.platformFee(),
  ]);
  const selectedDate = dates.find((d) => d.date === date)?.date ?? dates[0]?.date ?? null;
  const slots = selectedDate ? await availability.bookableSlots(line, branch, selectedDate) : [];
  const price = settings.priceOf(service.price, fee);
  res.render('pages/customer/book-slot', {
    title: t('appointment.bookTitle'),
    business,
    branch,
    line,
    service,
    hasManyServices: others.length > 1,
    dates,
    selectedDate,
    slots,
    free: isFree(price.total),
    total: formatMoney(price.total, SERVICE_CURRENCY),
    breakdown: Number(price.platformFee) > 0
      ? t('payment.breakdown', { price: moneyInText(price.servicePrice, SERVICE_CURRENCY), fee: moneyInText(price.platformFee, SERVICE_CURRENCY) })
      : null,
    holdMinutes: await settings.holdMinutesFor(branch),
  });
}

/** Step 3: hold the time and go to the appointment page (payment instructions). */
export async function hold(req, res) {
  const { service } = await loadService(req.params.slug, req.params.serviceId);
  const data = parse(v.hold, req.body);
  const appointment = await appointments.hold(req.user, service.id, data);
  req.flash('success', t(appointment.status === 'held' ? 'appointment.heldTitle' : 'appointment.confirmedTitle'));
  res.redirect(`/me/appointments/${appointment.reference}`);
}
