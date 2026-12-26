// Reports for owners (per service) and the platform admin (overview, settlement).
import * as reportModel from '../models/report.model.js';
import * as misc from '../models/misc.model.js';
import * as userModel from '../models/user.model.js';
import * as businessModel from '../models/business.model.js';
import * as paymentModel from '../models/payment.model.js';
import * as access from './access.service.js';
import { dateRange, addDays } from '../utils/dates.js';
import { badRequest } from '../utils/errors.js';
import { t } from '../locales/index.js';

const isoToday = () => new Date().toISOString().slice(0, 10);

/** Default period: last 30 days. Periods are capped at one year. */
export function normalizePeriod({ from, to }) {
  const end = to || isoToday();
  const start = from || addDays(end, -29);
  if (start > end) throw badRequest(t('validation.rangeOrder'));
  if (dateRange(start, end).length > 366) throw badRequest(t('validation.reportMaxYear'));
  return { from: start, to: end };
}

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);

/** Full owner report: per department tables, totals and daily chart series. */
export async function ownerReport(user, query) {
  access.assertOwnerOf(user, user.businessId);
  const period = normalizePeriod(query);
  const f = { ...period, businessId: user.businessId, departmentId: query.departmentId || null };

  const [appointments, fees, apptDaily] = await Promise.all([
    reportModel.appointmentSummary(f),
    reportModel.feeSummary(f),
    reportModel.appointmentsDaily(f),
  ]);

  const sum = (list, key) => list.reduce((s, r) => s + (r[key] ?? 0), 0);
  const attendedBase = sum(appointments, 'completed') + sum(appointments, 'no_show');

  // Fill missing days with zeros so charts have a continuous axis.
  const byDay = Object.fromEntries(apptDaily.map((r) => [r.day, r]));
  const daily = dateRange(period.from, period.to).map((day) => ({
    day,
    completed: byDay[day]?.completed ?? 0,
    noShow: byDay[day]?.no_show ?? 0,
    cancelled: byDay[day]?.cancelled ?? 0,
    open: byDay[day]?.open ?? 0,
  }));

  return {
    period,
    filters: { departmentId: f.departmentId },
    appointments: appointments.map((r) => ({ ...r, attendanceRate: pct(r.completed, r.completed + r.no_show) })),
    fees,
    totals: {
      appointments: sum(appointments, 'total'),
      completed: sum(appointments, 'completed'),
      consultationsDone: sum(appointments, 'consultations_done'),
      servicesDone: sum(appointments, 'services_done'),
      noShow: sum(appointments, 'no_show'),
      cancelled: sum(appointments, 'cancelled'),
      expired: sum(appointments, 'expired'),
      attendanceRate: pct(sum(appointments, 'completed'), attendedBase),
      income: sum(fees, 'share'),
      commission: sum(fees, 'commission'),
    },
    daily,
  };
}

export async function settlementReport(admin, query) {
  access.assertPlatformAdmin(admin);
  const period = normalizePeriod(query);
  return { period, rows: await reportModel.settlement(period) };
}

export async function ownerDashboard(user) {
  return reportModel.ownerToday(user.businessId);
}

export async function adminOverview() {
  const [businesses, roles, paidToday, bookingsToday] = await Promise.all([
    businessModel.count(),
    userModel.countByRole(),
    paymentModel.countSuccessSince(new Date(Date.now() - 86400_000)),
    reportModel.bookingsToday(),
  ]);
  return { businesses, customers: roles.customer ?? 0, paidToday, bookingsToday };
}

export const auditLog = (filters) => misc.listAudit(filters);
