// Business owner: plan (choose → pay through the platform's Whish link → wait for the admin)
// and the company profile with its custom link.
import QRCode from 'qrcode';
import * as planService from '../services/plan.service.js';
import * as businessService from '../services/business.service.js';
import { parse } from '../middleware/validate.js';
import { discardUpload } from '../middleware/upload.js';
import * as v from '../validators/staff.validators.js';
import { env } from '../config/env.js';
import { isFree } from '../utils/money.js';
import { absolute, companyPath } from '../utils/links.js';
import { clientIp } from '../utils/http.js';
import { t } from '../locales/ar.js';

const staffLayout = { layout: 'layouts/staff' };

export async function planPage(req, res) {
  const status = await planService.ownerStatus(req.user);
  res.render('pages/owner/plan', { ...staffLayout, title: t('plans.title'), ...status });
}

export async function payPage(req, res) {
  const plan = await planService.planForOwner(req.params.planId);
  const status = await planService.ownerStatus(req.user);
  if (status.pending) {
    req.flash('info', t('plans.alreadyPending'));
    return res.redirect('/owner/plan');
  }
  const free = isFree(plan.price);
  const panel = free ? null : await planService.paymentPanel(req.user, plan);
  res.render('pages/owner/plan-pay', {
    ...staffLayout,
    title: t('plans.payTitle', { name: plan.name }),
    plan,
    free,
    panel,
    activeBranches: status.activeBranches,
    maxUploadMb: env.MAX_UPLOAD_MB,
  });
}

/** Multipart form: transfer reference + optional proof. Free plans just confirm. */
export async function submitPayment(req, res) {
  let request;
  try {
    const data = parse(v.planPayment, req.body);
    request = await planService.requestPlan(req.user, req.params.planId, data, req.proof, clientIp(req));
  } catch (err) {
    await discardUpload(req);
    throw err;
  }
  req.flash('success', request.status === 'approved' ? t('plans.activated') : t('plans.submitted'));
  res.redirect(request.status === 'approved' ? '/owner' : '/owner/plan');
}

export async function cancelRequest(req, res) {
  await planService.cancelRequest(req.user, req.params.id);
  req.flash('success', t('plans.requestCancelled'));
  res.redirect('/owner/plan');
}

export async function proof(req, res) {
  const file = await planService.proofFile(req.user, req.params.id);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Disposition', 'inline');
  res.type(file.mime).sendFile(file.absolute);
}

// ── Company profile + custom link ───────────────────────────────

export async function companyPage(req, res) {
  const business = await businessService.findForOwner(req.user);
  const link = absolute(companyPath(business));
  const qrSvg = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.render('pages/owner/company', { ...staffLayout, title: t('company.settingsTitle'), business, link, qrSvg, siteUrl: absolute('/') });
}

export async function saveCompany(req, res) {
  const data = parse(v.company, req.body);
  await businessService.updateCompany(req.user, data, clientIp(req));
  req.flash('success', t('common.saved'));
  res.redirect('/owner/company');
}
