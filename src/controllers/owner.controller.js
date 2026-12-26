// Business owner: dashboard, appointments (attendance, notes, cancel), the company profile (public
// page), settings (hours, holidays, booking rules), departments + their free times, services,
// reports, reviews, audit.
import QRCode from 'qrcode';
import * as siteService from '../services/site.service.js';
import * as businessService from '../services/business.service.js';
import * as catalog from '../services/catalog.service.js';
import * as availability from '../services/availability.service.js';
import * as appointments from '../services/appointment.service.js';
import * as offers from '../services/offer.service.js';
import * as changeRequests from '../services/change-request.service.js';
import * as notes from '../services/note.service.js';
import * as reportService from '../services/report.service.js';
import * as reviewService from '../services/review.service.js';
import * as settings from '../services/settings.service.js';
import { absolute, companyPath } from '../utils/links.js';
import { parse } from '../middleware/validate.js';
import { discardImages, mediaUrl } from '../middleware/media.js';
import * as v from '../validators/staff.validators.js';
import { APPOINTMENT_STATUSES, COMPANY_CATEGORIES, MAX_PROFILE_PHOTOS, SERVICE_CURRENCY } from '../config/constants.js';
import { env } from '../config/env.js';
import { isoDate } from '../validators/common.js';
import { toCsv, sendCsv } from '../utils/csv.js';
import { formatMoney, moneyInText } from '../utils/money.js';
import { todayIn, addDays } from '../utils/dates.js';
import { clientIp } from '../utils/http.js';
import { t } from '../locales/index.js';

const staffLayout = { layout: 'layouts/staff' };

/**
 * The overview: new bookings waiting for the clinic (accept / decline right here) and today's
 * appointments (attended / no-show once their time has come). Nothing else (client decision).
 */
export async function dashboard(req, res) {
  const [business, branch] = await Promise.all([businessService.findForOwner(req.user), siteService.siteFor(req.user)]);
  const today = todayIn(branch.timezone);
  const [waiting, agenda] = await Promise.all([
    appointments.listForStaff(req.user, { status: 'pending', limit: 100 }),
    appointments.listForStaff(req.user, { date: today }),
  ]);
  res.render('pages/owner/dashboard', {
    ...staffLayout,
    title: t('owner.title'),
    business,
    branch,
    approved: Boolean(business.approvedAt),
    waiting: waiting.sort((x, y) => new Date(x.appointment.startsAt) - new Date(y.appointment.startsAt)),
    agenda: agenda.filter((x) => ['confirmed', 'completed', 'no_show'].includes(x.appointment.status)),
    today,
    now: new Date(),
  });
}

/** What the menu badges show (the page asks every 30 s; new bookings appear without a reload). */
export async function liveCounts(req, res) {
  res.set('Cache-Control', 'no-store');
  res.json({ pending: await appointments.countAwaitingClinic(req.user) });
}

/** Where to go after a decision: back to the overview or the list when asked, else the booking. */
const backTo = (req) => (/^\/owner(\/appointments(\/\d{1,10})?)?(\?[\w=&%-]*)?$/.test(String(req.body.back ?? '')) ? req.body.back : `/owner/appointments/${req.params.id}`);

export async function appointmentAccept(req, res) {
  await appointments.acceptByClinic(req.user, req.params.id, clientIp(req));
  req.flash('success', t('owner.bookingAccepted'));
  res.redirect(backTo(req));
}

export async function appointmentDecline(req, res) {
  const { reason } = parse(v.cancelReason, req.body);
  await appointments.declineByClinic(req.user, req.params.id, reason, clientIp(req));
  req.flash('success', t('owner.bookingDeclined'));
  res.redirect(backTo(req));
}

// ── Appointments ─────────────────────────────────────────────────

export async function appointmentsPage(req, res) {
  const [branch, { departments }] = await Promise.all([siteService.siteFor(req.user), siteService.listDepartments(req.user)]);
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  const status = APPOINTMENT_STATUSES.includes(req.query.status) ? req.query.status : null;
  // Bookings waiting for the clinic are shown for every day unless a day is chosen.
  const everyDay = req.query.date === 'all' || q || (status === 'pending' && !req.query.date);
  const date = everyDay ? null : (isoDate.safeParse(req.query.date).success ? req.query.date : todayIn(branch.timezone));
  const departmentId = Number(req.query.departmentId) || null;
  const list = await appointments.listForStaff(req.user, { date, departmentId, status, q });
  res.render('pages/owner/appointments', {
    ...staffLayout,
    title: t('owner.appointments'),
    list,
    departments,
    filters: { date: date ?? '', departmentId, status, q },
    statuses: APPOINTMENT_STATUSES,
    today: todayIn(branch.timezone),
  });
}

export async function appointmentPage(req, res) {
  const view = await appointments.staffView(req.user, req.params.id);
  const a = view.appointment;
  const started = new Date(a.startsAt) <= new Date();
  const [offerList, procedures, { departments }, fee, sourceOffer] = await Promise.all([
    offers.forConsultation(req.user, a),
    catalog.proceduresForOwner(req.user),
    siteService.listDepartments(req.user),
    settings.platformFee(),
    offers.offerOfAppointment(a),
  ]);
  res.render('pages/owner/appointment', {
    ...staffLayout,
    title: a.reference,
    view,
    a,
    canMarkAttended: started && ['confirmed', 'no_show'].includes(a.status),
    canMarkNoShow: started && ['confirmed', 'completed'].includes(a.status),
    canCancel: ['held', 'pending', 'confirmed'].includes(a.status),
    pendingRequest: view.requests.find((r) => r.request.status === 'pending') ?? null,
    canDecide: a.status === 'pending',
    // A service for the patient: offered once the booking is confirmed (before or after the visit).
    offerList,
    canPropose: ['confirmed', 'completed'].includes(a.status) && !a.offerId && !offerList.some((o) => ['proposed', 'accepted'].includes(o.offer.status)),
    procedures,
    departments: departments.filter((d) => d.isActive),
    platformFee: Number(fee),
    sourceOffer,
  });
}

export async function proposeOffer(req, res) {
  const data = parse(v.offer, req.body);
  await offers.propose(req.user, req.params.id, data, clientIp(req));
  req.flash('success', t('offers.proposed'));
  res.redirect(`/owner/appointments/${req.params.id}#procedure`);
}

export async function withdrawOffer(req, res) {
  const offer = await offers.withdraw(req.user, req.params.offerId, clientIp(req));
  req.flash('success', t('offers.withdrawn'));
  res.redirect(`/owner/appointments/${offer.consultationId}#procedure`);
}

// ── Cancel / move requests ───────────────────────────────────────

export async function requestsPage(req, res) {
  const list = await changeRequests.pendingForCompany(req.user);
  res.render('pages/owner/requests', { ...staffLayout, title: t('requests.title'), list });
}

/** Back to where the owner decided (the list, or the booking's page). */
const afterDecision = (req) => (/^\/owner\/appointments\/\d{1,10}$/.test(String(req.body.back ?? '')) ? req.body.back : '/owner/requests');

export async function approveRequest(req, res) {
  await changeRequests.approve(req.user, req.params.requestId, clientIp(req));
  req.flash('success', t('requests.approved'));
  res.redirect(afterDecision(req));
}

export async function rejectRequest(req, res) {
  const { note } = parse(v.requestReject, req.body);
  await changeRequests.reject(req.user, req.params.requestId, note, clientIp(req));
  req.flash('success', t('requests.rejected'));
  res.redirect(afterDecision(req));
}

export async function appointmentAttendance(req, res) {
  const outcome = req.params.outcome === 'attended' ? 'attended' : req.params.outcome === 'no-show' ? 'no_show' : null;
  await appointments.markAttendance(req.user, req.params.id, outcome);
  req.flash('success', outcome === 'attended' ? t('owner.attendanceSaved') : t('owner.noShowSaved'));
  res.redirect(backTo(req));
}

export async function appointmentCancel(req, res) {
  const { reason } = parse(v.cancelReason, req.body);
  await appointments.cancelByStaff(req.user, req.params.id, reason, clientIp(req));
  req.flash('success', t('owner.cancelledByCompany'));
  res.redirect(`/owner/appointments/${req.params.id}`);
}

export async function appointmentNote(req, res) {
  const { body, kind } = parse(v.staffNote, req.body);
  await notes.addStaffNote(req.user, req.params.id, kind, body);
  req.flash('success', t('notes.added'));
  res.redirect(`/owner/appointments/${req.params.id}#notes`);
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
    map: { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION, googleKey: env.GOOGLE_MAPS_API_KEY },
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

// ── Settings: booking rules, hours, holidays ─────────────────────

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

// ── Services ─────────────────────────────────────────────────────

export async function services(req, res) {
  const [list, { departments }, fee] = await Promise.all([catalog.listForOwner(req.user), siteService.listDepartments(req.user), settings.platformFee()]);
  res.render('pages/owner/services', {
    ...staffLayout,
    title: t('services.title'),
    // Every service is the doctor's to offer a patient (customers book only consultations).
    procedures: list
      .filter((s) => s.kind === 'procedure')
      .map((s) => ({ ...s, priceText: formatMoney(s.price.servicePrice, SERVICE_CURRENCY), shareText: formatMoney(s.price.companyShare, SERVICE_CURRENCY) })),
    departmentCount: departments.length,
    platformFee: moneyInText(fee, SERVICE_CURRENCY),
  });
}

async function serviceForm(req, res, service) {
  const [{ departments }, fee] = await Promise.all([siteService.listDepartments(req.user), settings.platformFee()]);
  res.render('pages/owner/service-form', {
    ...staffLayout,
    title: service ? t('services.edit') : t('services.new'),
    service,
    departments,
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

// ── Departments ──────────────────────────────────────────────────

export async function departments(req, res) {
  const { branch, departments: list } = await siteService.listDepartments(req.user);
  // A single department goes straight to its free times: most companies never need another.
  if (list.length === 1 && req.query.all !== '1') return res.redirect(`/owner/departments/${list[0].id}/slots`);
  res.render('pages/owner/departments', { ...staffLayout, title: t('owner.departments'), branch, list });
}

export async function newDepartment(req, res) {
  res.render('pages/owner/department-form', { ...staffLayout, title: t('owner.newDepartment'), department: null, platformFee: Number(await settings.platformFee()) });
}

export async function createDepartment(req, res) {
  const data = parse(v.department, req.body);
  const department = await siteService.createDepartment(req.user, data, clientIp(req));
  req.flash('success', t('owner.departmentCreated'));
  res.redirect(`/owner/departments/${department.id}/slots`);
}

export async function editDepartment(req, res) {
  const { department } = await siteService.departmentForOwner(req.user, req.params.departmentId);
  res.render('pages/owner/department-form', { ...staffLayout, title: t('owner.editDepartment'), department, platformFee: Number(await settings.platformFee()) });
}

export async function updateDepartment(req, res) {
  const data = parse(v.department, req.body);
  await siteService.updateDepartment(req.user, req.params.departmentId, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/departments?all=1');
}

// ── Slots (free appointment times of a department) ───────────────

const slotsHref = (departmentId, date) => `/owner/departments/${departmentId}/slots?date=${date}`;

export async function slots(req, res) {
  const [{ department, branch }, { departments: all }] = await Promise.all([
    siteService.departmentForOwner(req.user, req.params.departmentId),
    siteService.listDepartments(req.user),
  ]);
  const today = todayIn(branch.timezone);
  const date = isoDate.safeParse(req.query.date).success ? req.query.date : today;
  const day = await availability.daySlots(req.user, department.id, date);
  res.render('pages/owner/slots', {
    ...staffLayout,
    title: t('owner.slotsTitle', { department: department.name }),
    department,
    departments: all,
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
  const created = await availability.generateSlots(req.user, req.params.departmentId, data, clientIp(req));
  req.flash('success', t('owner.generated', { count: created }));
  res.redirect(slotsHref(req.params.departmentId, data.fromDate));
}

export async function addSlot(req, res) {
  const data = parse(v.singleSlot, req.body);
  await availability.addSlot(req.user, req.params.departmentId, data);
  req.flash('success', t('common.saved'));
  res.redirect(slotsHref(req.params.departmentId, data.date));
}

export async function toggleSlot(req, res) {
  const slot = await availability.setSlotOpen(req.user, req.params.slotId, req.body.open === '1');
  res.redirect(slotsHref(slot.departmentId, slot.localDate));
}

export async function deleteSlot(req, res) {
  const slot = await availability.deleteSlot(req.user, req.params.slotId);
  req.flash('success', t('owner.slotDeleted'));
  res.redirect(slotsHref(slot.departmentId, slot.localDate));
}

export async function closeDay(req, res) {
  const { date } = parse(v.holiday.pick({ date: true }), req.body);
  const count = await availability.closeDay(req.user, req.params.departmentId, date, clientIp(req));
  req.flash('success', t('owner.dayClosed', { count }));
  res.redirect(slotsHref(req.params.departmentId, date));
}

// ── Reports ──────────────────────────────────────────────────────

async function reportData(req) {
  const query = parse(v.reportQuery, req.query);
  return reportService.ownerReport(req.user, query);
}

export async function reports(req, res) {
  const [report, { departments: list }] = await Promise.all([reportData(req), siteService.listDepartments(req.user)]);
  res.render('pages/owner/reports', { ...staffLayout, title: t('reports.title'), report, departments: list });
}

export async function exportCsv(req, res) {
  const report = await reportData(req);
  const { from, to } = report.period;
  const type = req.query.type;
  if (type === 'fees') {
    return sendCsv(res, `income-${from}-${to}.csv`, toCsv(report.fees, [
      { key: 'department_name', label: t('common.department') },
      { key: 'currency', label: t('common.currency') },
      { key: 'bookings', label: t('reports.appointments') },
      { key: 'online', label: t('reports.online') },
      { key: 'cash', label: t('reports.cash') },
      { key: 'commission', label: t('price.commission') },
      { key: 'share', label: t('price.yourShare') },
    ]));
  }
  if (type === 'daily') {
    return sendCsv(res, `daily-${from}-${to}.csv`, toCsv(report.daily, [
      { key: 'day', label: t('common.date') },
      { key: 'completed', label: t('reports.attended') },
      { key: 'noShow', label: t('reports.noShows') },
      { key: 'cancelled', label: t('reports.cancellations') },
      { key: 'open', label: t('reports.open') },
    ]));
  }
  return sendCsv(res, `appointments-${from}-${to}.csv`, toCsv(report.appointments, [
    { key: 'department_name', label: t('common.department') },
    { key: 'total', label: t('reports.appointments') },
    { key: 'consultations_done', label: t('reports.consultationsDone') },
    { key: 'services_done', label: t('reports.servicesDone') },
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
