// Platform admin: companies, platform settings (Whish link, platform fee), payment verification,
// settlement report, notification log and audit log.
import * as businessService from '../services/business.service.js';
import * as planService from '../services/plan.service.js';
import { CURRENCIES, COMPANY_CATEGORIES } from '../config/constants.js';
import * as settingsService from '../services/settings.service.js';
import * as payments from '../services/payment.service.js';
import * as reportService from '../services/report.service.js';
import * as notificationModel from '../models/notification.model.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/staff.validators.js';
import { toCsv, sendCsv } from '../utils/csv.js';
import { clientIp } from '../utils/http.js';
import { t } from '../locales/index.js';

const staffLayout = { layout: 'layouts/staff' };

export async function dashboard(req, res) {
  const [stats, pendingPlans] = await Promise.all([reportService.adminOverview(), planService.countPending()]);
  res.render('pages/admin/dashboard', { ...staffLayout, title: t('admin.title'), stats, pendingPlans });
}

export async function businesses(req, res) {
  res.render('pages/admin/businesses', { ...staffLayout, title: t('admin.businesses'), list: await businessService.list() });
}

export async function newBusiness(req, res) {
  res.render('pages/admin/business-form', {
    ...staffLayout,
    title: t('admin.newBusiness'),
    plans: await planService.listAll(),
    categories: COMPANY_CATEGORIES.map((key) => [key, t(`categories.${key}`)]),
  });
}

export async function createBusiness(req, res) {
  const data = parse(v.business, req.body);
  await businessService.createWithOwner(req.user, data, clientIp(req));
  req.flash('success', t('admin.businessCreated'));
  res.redirect('/admin/businesses');
}

export async function toggleBusiness(req, res) {
  await businessService.setActive(req.user, req.params.id, req.body.active === '1', clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/admin/businesses');
}

export async function settings(req, res) {
  res.render('pages/admin/settings', { ...staffLayout, title: t('admin.settings'), settings: await settingsService.getSettings() });
}

export async function saveSettings(req, res) {
  const data = parse(v.platformSettings, req.body);
  await settingsService.updateSettings(req.user, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/admin/settings');
}

// ── Payment verification ─────────────────────────────────────────

export async function paymentQueue(req, res) {
  const [pending, history] = await Promise.all([payments.adminQueue(), payments.adminHistory()]);
  res.render('pages/admin/payments', { ...staffLayout, title: t('admin.payments'), pending, history: history.slice(0, 50) });
}

export async function confirmPayment(req, res) {
  await payments.confirmPayment(req.user, req.params.id, clientIp(req));
  req.flash('success', t('admin.paymentConfirmed'));
  res.redirect('/admin/payments');
}

export async function rejectPayment(req, res) {
  const { reason } = parse(v.rejectPayment, req.body);
  await payments.rejectPayment(req.user, req.params.id, reason, clientIp(req));
  req.flash('success', t('admin.paymentRejected'));
  res.redirect('/admin/payments');
}

export async function refunds(req, res) {
  res.render('pages/admin/refunds', { ...staffLayout, title: t('refunds.title'), ...(await payments.refundQueue()) });
}

export async function markRefunded(req, res) {
  const { refundRef } = parse(v.refund, req.body);
  await payments.markRefunded(req.user, req.params.id, refundRef, clientIp(req));
  req.flash('success', t('refunds.done'));
  res.redirect('/admin/refunds');
}

export async function proof(req, res) {
  const file = await payments.proofFile(req.user, req.params.id);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Disposition', 'inline');
  res.type(file.mime).sendFile(file.absolute);
}

// ── Plans and plan requests ──────────────────────────────────────

export async function plans(req, res) {
  res.render('pages/admin/plans', { ...staffLayout, title: t('plans.adminTitle'), list: await planService.listAll() });
}

export function newPlan(req, res) {
  res.render('pages/admin/plan-form', { ...staffLayout, title: t('plans.newPlan'), plan: null, currencies: CURRENCIES });
}

export async function createPlan(req, res) {
  const data = parse(v.plan, req.body);
  await planService.create(req.user, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/admin/plans');
}

export async function editPlan(req, res) {
  const plan = await planService.findForAdmin(req.user, req.params.id);
  res.render('pages/admin/plan-form', { ...staffLayout, title: t('plans.editPlan'), plan, currencies: CURRENCIES });
}

export async function updatePlan(req, res) {
  const data = parse(v.plan, req.body);
  await planService.update(req.user, req.params.id, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/admin/plans');
}

export async function planRequests(req, res) {
  const queue = await planService.adminQueue();
  res.render('pages/admin/plan-requests', { ...staffLayout, title: t('plans.requestsTitle'), ...queue });
}

export async function approvePlan(req, res) {
  await planService.approve(req.user, req.params.id, clientIp(req));
  req.flash('success', t('plans.approved'));
  res.redirect('/admin/plan-requests');
}

export async function rejectPlan(req, res) {
  const { reason } = parse(v.planReject, req.body);
  await planService.reject(req.user, req.params.id, reason, clientIp(req));
  req.flash('success', t('plans.rejected'));
  res.redirect('/admin/plan-requests');
}

export async function planProof(req, res) {
  const file = await planService.proofFile(req.user, req.params.id);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Disposition', 'inline');
  res.type(file.mime).sendFile(file.absolute);
}

// ── Reports & logs ───────────────────────────────────────────────

export async function settlement(req, res) {
  const query = parse(v.reportQuery, req.query);
  const report = await reportService.settlementReport(req.user, query);
  if (req.query.format === 'csv') {
    return sendCsv(res, `settlement-${report.period.from}-${report.period.to}.csv`, toCsv(report.rows, [
      { key: 'business_name', label: t('common.business') },
      { key: 'currency', label: t('common.currency') },
      { key: 'count', label: t('reports.appointments') },
      { key: 'total', label: t('settlement.paid') },
      { key: 'platform_fees', label: t('settlement.platformFees') },
      { key: 'company_share', label: t('settlement.companyShare') },
    ]));
  }
  res.render('pages/admin/settlement', { ...staffLayout, title: t('admin.settlement'), report });
}

export async function notifications(req, res) {
  const channel = ['sms', 'push'].includes(req.query.channel) ? req.query.channel : undefined;
  const list = await notificationModel.listRecent({ limit: 200, channel });
  res.render('pages/admin/notifications', { ...staffLayout, title: t('admin.notifications'), list, channel });
}

export async function audit(req, res) {
  const logs = await reportService.auditLog({});
  res.render('pages/admin/audit', { ...staffLayout, title: t('admin.audit'), logs });
}
