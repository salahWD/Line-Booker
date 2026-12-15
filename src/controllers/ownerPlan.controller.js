// Business owner: plan (choose → pay through the platform's Whish link → wait for the admin)
// The company profile lives in owner.controller.js.
import * as planService from '../services/plan.service.js';
import { parse } from '../middleware/validate.js';
import { discardUpload } from '../middleware/upload.js';
import * as v from '../validators/staff.validators.js';
import { env } from '../config/env.js';
import { isFree } from '../utils/money.js';
import { clientIp } from '../utils/http.js';
import { t } from '../locales/index.js';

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
