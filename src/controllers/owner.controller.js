// Business owner: dashboard, the company profile (public page), settings (hours, holidays,
// booking rules, display), services, lines + free times, staff, reports, reviews, audit.
import QRCode from 'qrcode';
import * as siteService from '../services/site.service.js';
import * as businessService from '../services/business.service.js';
import * as catalog from '../services/catalog.service.js';
import * as staffService from '../services/staff.service.js';
import * as availability from '../services/availability.service.js';
import * as reportService from '../services/report.service.js';
import * as reviewService from '../services/review.service.js';
import * as settings from '../services/settings.service.js';
import * as planModel from '../models/plan.model.js';
import * as lineModel from '../models/line.model.js';
import { absolute, companyPath } from '../utils/links.js';
import { parse } from '../middleware/validate.js';
import { discardImages, mediaUrl } from '../middleware/media.js';
import * as v from '../validators/staff.validators.js';
import { COMPANY_CATEGORIES, MAX_PROFILE_PHOTOS, QUEUE_POLICIES, SERVICE_CURRENCY } from '../config/constants.js';
import { env } from '../config/env.js';
import { isoDate } from '../validators/common.js';
import { toCsv, sendCsv } from '../utils/csv.js';
import { formatMoney, moneyInText } from '../utils/money.js';
import { todayIn, addDays } from '../utils/dates.js';
import { clientIp } from '../utils/http.js';
import { t } from '../locales/ar.js';

const staffLayout = { layout: 'layouts/staff' };

export async function dashboard(req, res) {
  const business = await businessService.findForOwner(req.user);
  const [today, plan, branch, services] = await Promise.all([
    reportService.ownerDashboard(req.user),
    planModel.findById(business.planId),
    siteService.siteFor(req.user),
    catalog.listForOwner(req.user),
  ]);
  const lines = await lineModel.listByBranch(branch.id);
  // What a new company still has to do before customers see a complete page.
  const todo = [
    !business.logoPath && { href: '/owner/profile#images', label: t('owner.todoLogo') },
    (!branch.city || branch.latitude == null) && { href: '/owner/profile#location', label: t('owner.todoLocation') },
    !business.description && { href: '/owner/profile', label: t('owner.todoDescription') },
    !services.length && { href: '/owner/services/new', label: t('owner.todoServices') },
  ].filter(Boolean);
  res.render('pages/owner/dashboard', {
    ...staffLayout,
    title: t('owner.title'),
    today: today[0] ?? null,
    business,
    plan,
    lines,
    todo,
    stats: { bookings: business.bookingsCount, rating: business.ratingCount ? Number(business.ratingAvg) : null, reviews: business.ratingCount },
    companyLink: absolute(companyPath(business)),
  });
}

// ── Company profile (the public page) ────────────────────────────

export async function profilePage(req, res) {
  const { business, branch, photos } = await businessService.profileFor(req.user);
  const link = absolute(companyPath(business));
  const qrSvg = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.render('pages/owner/profile', {
    ...staffLayout,
    title: t('profile.title'),
    business,
    branch,
    logo: mediaUrl(business.logoPath),
    cover: mediaUrl(business.coverPath),
    photos: photos.map((p) => ({ id: p.id, url: mediaUrl(p.path) })),
    maxPhotos: MAX_PROFILE_PHOTOS,
    maxUploadMb: env.MAX_UPLOAD_MB,
    categories: COMPANY_CATEGORIES.map((key) => [key, t(`categories.${key}`)]),
    link,
    qrSvg,
    siteUrl: absolute('/'),
    map: { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION },
  });
}

export async function saveProfile(req, res) {
  const data = parse(v.profile, req.body);
  await businessService.updateProfile(req.user, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/profile');
}

/** Logo or cover (one image); the old file is removed. */
export function uploadImage(kind) {
  return async (req, res) => {
    const [image] = req.images ?? [];
    if (!image) {
      req.flash('error', t('media.noFile'));
      return res.redirect('/owner/profile#images');
    }
    try {
      await businessService.setImage(req.user, kind, image.fileName, clientIp(req));
    } catch (err) {
      await discardImages(req);
      throw err;
    }
    req.flash('success', t('common.saved'));
    res.redirect('/owner/profile#images');
  };
}

export function removeImage(kind) {
  return async (req, res) => {
    await businessService.setImage(req.user, kind, null, clientIp(req));
    req.flash('success', t('common.saved'));
    res.redirect('/owner/profile#images');
  };
}

export async function uploadPhotos(req, res) {
  try {
    await businessService.addPhotos(req.user, (req.images ?? []).map((i) => i.fileName));
  } catch (err) {
    await discardImages(req);
    throw err;
  }
  req.flash('success', t('media.photosAdded', { count: req.images.length }));
  res.redirect('/owner/profile#photos');
}

export async function deletePhoto(req, res) {
  await businessService.removePhoto(req.user, req.params.photoId);
  req.flash('success', t('media.photoDeleted'));
  res.redirect('/owner/profile#photos');
}

// ── Settings: booking rules, hours, holidays, display ────────────

export async function settingsPage(req, res) {
  const data = await siteService.settingsData(req.user);
  res.render('pages/owner/settings', { ...staffLayout, title: t('owner.settings'), ...data });
}

export async function saveSettings(req, res) {
  const data = parse(v.siteSettings, req.body);
  await siteService.updateSettings(req.user, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/settings');
}

export async function saveHours(req, res) {
  const rows = parse(v.hours, req.body);
  await siteService.setHours(req.user, rows, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/settings#hours');
}

export async function addHoliday(req, res) {
  const { date, reason } = parse(v.holiday, req.body);
  await siteService.addHoliday(req.user, date, reason);
  req.flash('success', t('common.saved'));
  res.redirect('/owner/settings#holidays');
}

export async function removeHoliday(req, res) {
  await siteService.removeHoliday(req.user, req.params.holidayId);
  res.redirect('/owner/settings#holidays');
}

export async function regenerateDisplay(req, res) {
  await siteService.regenerateDisplayToken(req.user, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/settings#display');
}

// ── Services ─────────────────────────────────────────────────────

export async function services(req, res) {
  const [list, { lines }, fee] = await Promise.all([catalog.listForOwner(req.user), siteService.listLines(req.user), settings.platformFee()]);
  res.render('pages/owner/services', {
    ...staffLayout,
    title: t('services.title'),
    list: list.map((s) => ({ ...s, priceText: formatMoney(s.price.servicePrice, SERVICE_CURRENCY), totalText: formatMoney(s.price.total, SERVICE_CURRENCY) })),
    lineCount: lines.length,
    platformFee: moneyInText(fee, SERVICE_CURRENCY),
  });
}

async function serviceForm(req, res, service) {
  const [{ lines }, fee] = await Promise.all([siteService.listLines(req.user), settings.platformFee()]);
  res.render('pages/owner/service-form', {
    ...staffLayout,
    title: service ? t('services.edit') : t('services.new'),
    service,
    lines,
    platformFee: Number(fee),
  });
}

export const newService = (req, res) => serviceForm(req, res, null);

export async function editService(req, res) {
  return serviceForm(req, res, await catalog.serviceForOwner(req.user, req.params.serviceId));
}

export async function createService(req, res) {
  const data = parse(v.service, req.body);
  await catalog.create(req.user, data, clientIp(req));
  req.flash('success', t('services.created'));
  res.redirect('/owner/services');
}

export async function updateService(req, res) {
  const data = parse(v.service, req.body);
  await catalog.update(req.user, req.params.serviceId, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/services');
}

export async function deleteService(req, res) {
  const outcome = await catalog.remove(req.user, req.params.serviceId, clientIp(req));
  req.flash('success', outcome === 'hidden' ? t('services.hidden') : t('services.deleted'));
  res.redirect('/owner/services');
}

// ── Lines ────────────────────────────────────────────────────────

export async function lines(req, res) {
  const { branch, lines: list } = await siteService.listLines(req.user);
  res.render('pages/owner/lines', { ...staffLayout, title: t('owner.lines'), branch, list });
}

export async function newLine(req, res) {
  res.render('pages/owner/line-form', { ...staffLayout, title: t('owner.newLine'), line: null, policies: QUEUE_POLICIES });
}

export async function createLine(req, res) {
  const data = parse(v.line, req.body);
  const line = await siteService.createLine(req.user, data, clientIp(req));
  req.flash('success', t('owner.lineCreated'));
  res.redirect(`/owner/lines/${line.id}/edit`);
}

export async function editLine(req, res) {
  const { line, branch } = await siteService.lineForOwner(req.user, req.params.lineId);
  res.render('pages/owner/line-form', { ...staffLayout, title: t('owner.editLine'), branch, line, policies: QUEUE_POLICIES });
}

export async function updateLine(req, res) {
  const data = parse(v.line, req.body);
  await siteService.updateLine(req.user, req.params.lineId, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect(`/owner/lines/${req.params.lineId}/edit`);
}

// ── Slots (free appointment times) ───────────────────────────────

export async function slots(req, res) {
  const { line, branch } = await siteService.lineForOwner(req.user, req.params.lineId);
  const today = todayIn(branch.timezone);
  const date = isoDate.safeParse(req.query.date).success ? req.query.date : today;
  const day = await availability.daySlots(req.user, line.id, date);
  res.render('pages/owner/slots', {
    ...staffLayout,
    title: t('owner.slotsTitle', { line: line.name }),
    line,
    branch,
    date,
    prevDate: addDays(date, -1),
    nextDate: addDays(date, 1),
    today,
    defaultTo: addDays(today, 27),
    slots: day.slots,
  });
}

export async function generateSlots(req, res) {
  const data = parse(v.slotGenerator, req.body);
  const created = await availability.generateSlots(req.user, req.params.lineId, data, clientIp(req));
  req.flash('success', t('owner.generated', { count: created }));
  res.redirect(`/owner/lines/${req.params.lineId}/slots?date=${data.fromDate}`);
}

export async function addSlot(req, res) {
  const data = parse(v.singleSlot, req.body);
  await availability.addSlot(req.user, req.params.lineId, data);
  req.flash('success', t('common.saved'));
  res.redirect(`/owner/lines/${req.params.lineId}/slots?date=${data.date}`);
}

export async function toggleSlot(req, res) {
  const slot = await availability.setSlotOpen(req.user, req.params.slotId, req.body.open === '1');
  res.redirect(`/owner/lines/${slot.lineId}/slots?date=${slot.localDate}`);
}

export async function deleteSlot(req, res) {
  const slot = await availability.deleteSlot(req.user, req.params.slotId);
  req.flash('success', t('owner.slotDeleted'));
  res.redirect(`/owner/lines/${slot.lineId}/slots?date=${slot.localDate}`);
}

export async function closeDay(req, res) {
  const { date } = parse(v.holiday.pick({ date: true }), req.body);
  const count = await availability.closeDay(req.user, req.params.lineId, date, clientIp(req));
  req.flash('success', t('owner.dayClosed', { count }));
  res.redirect(`/owner/lines/${req.params.lineId}/slots?date=${date}`);
}

// ── Staff (operators) ────────────────────────────────────────────

export async function operators(req, res) {
  const list = await staffService.listOperators(req.user);
  res.render('pages/owner/operators', { ...staffLayout, title: t('owner.operators'), list });
}

export async function newOperator(req, res) {
  res.render('pages/owner/operator-form', { ...staffLayout, title: t('owner.newOperator'), operator: null });
}

export async function createOperator(req, res) {
  const data = parse(v.operatorCreate, req.body);
  await staffService.createOperator(req.user, data, clientIp(req));
  req.flash('success', t('owner.operatorCreated'));
  res.redirect('/owner/operators');
}

export async function editOperator(req, res) {
  const operator = await staffService.getOperator(req.user, req.params.id);
  res.render('pages/owner/operator-form', { ...staffLayout, title: t('owner.editOperator'), operator });
}

export async function updateOperator(req, res) {
  const data = parse(v.operatorUpdate, req.body);
  await staffService.updateOperator(req.user, req.params.id, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/operators');
}

// ── Reports ──────────────────────────────────────────────────────

async function reportData(req) {
  const query = parse(v.reportQuery, req.query);
  return reportService.ownerReport(req.user, query);
}

export async function reports(req, res) {
  const [report, { lines: lineList }] = await Promise.all([reportData(req), siteService.listLines(req.user)]);
  res.render('pages/owner/reports', { ...staffLayout, title: t('reports.title'), report, lines: lineList });
}

export async function exportCsv(req, res) {
  const report = await reportData(req);
  const { from, to } = report.period;
  const type = req.query.type;
  if (type === 'tickets') {
    return sendCsv(res, `tickets-${from}-${to}.csv`, toCsv(report.tickets, [
      { key: 'line_name', label: t('common.line') },
      { key: 'total', label: t('reports.tickets') },
      { key: 'walk_ins', label: t('reports.walkIns') },
      { key: 'from_appointments', label: t('reports.fromAppointments') },
      { key: 'served', label: t('reports.served') },
      { key: 'avg_wait', label: `${t('reports.avgWait')} (${t('reports.minutesUnit')})` },
      { key: 'p90_wait', label: `${t('reports.p90Wait')} (${t('reports.minutesUnit')})` },
      { key: 'accuracy', label: `${t('reports.accuracy')} %` },
      { key: 'mae', label: `${t('reports.mae')} (${t('reports.minutesUnit')})` },
    ]));
  }
  if (type === 'fees') {
    return sendCsv(res, `income-${from}-${to}.csv`, toCsv(report.fees, [
      { key: 'service_name', label: t('services.service') },
      { key: 'currency', label: t('common.currency') },
      { key: 'bookings', label: t('reports.appointments') },
      { key: 'expected', label: t('reports.expectedFees') },
      { key: 'confirmed', label: t('reports.confirmedFees') },
      { key: 'awaiting', label: t('payment.statusLabels.awaiting_verification') },
    ]));
  }
  if (type === 'daily') {
    return sendCsv(res, `daily-${from}-${to}.csv`, toCsv(report.daily, [
      { key: 'day', label: t('common.date') },
      { key: 'completed', label: t('reports.attended') },
      { key: 'noShow', label: t('reports.noShows') },
      { key: 'cancelled', label: t('reports.cancellations') },
      { key: 'tickets', label: t('reports.tickets') },
      { key: 'avgWait', label: t('reports.avgWait') },
    ]));
  }
  return sendCsv(res, `appointments-${from}-${to}.csv`, toCsv(report.appointments, [
    { key: 'line_name', label: t('common.line') },
    { key: 'total', label: t('reports.appointments') },
    { key: 'completed', label: t('reports.attended') },
    { key: 'no_show', label: t('reports.noShows') },
    { key: 'cancelled', label: t('reports.cancellations') },
    { key: 'expired', label: t('reports.expired') },
    { key: 'attendanceRate', label: `${t('reports.attendanceRate')} %` },
  ]));
}

// ── Reviews & audit ──────────────────────────────────────────────

export async function reviews(req, res) {
  const list = await reviewService.listForOwner(req.user, {});
  res.render('pages/owner/reviews', { ...staffLayout, title: t('owner.reviews'), list });
}

export async function replyReview(req, res) {
  const { reply } = parse(v.reply, req.body);
  await reviewService.reply(req.user, req.params.id, reply, clientIp(req));
  req.flash('success', t('reviews.replied'));
  res.redirect('/owner/reviews');
}

export async function audit(req, res) {
  const logs = await reportService.auditLog({ businessId: req.user.businessId });
  res.render('pages/owner/audit', { ...staffLayout, title: t('owner.audit'), logs });
}
