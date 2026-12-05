// Subscription plans for businesses.
//
//   owner registers ──▶ business exists, no plan (dashboard locked on the plan page)
//        │ picks a plan, pays through the PLATFORM's Whish link, submits the transfer
//        ▼
//   plan request: pending  (one at a time per business)
//        │ platform admin checks the money arrived (in Whish), then
//        │   approve → plan active: branch limit + expiry set, company pages go live
//        │   reject  → reason shown to the owner, who may try again
//        ▼
//   approved. Renewing the same plan before it ends extends from the current end date.
//
// A plan with price 0 is activated immediately (no payment to verify).
import fs from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import { transaction, isUniqueViolation } from '../config/db.js';
import { env } from '../config/env.js';
import * as planModel from '../models/plan.model.js';
import * as businessModel from '../models/business.model.js';
import * as branchModel from '../models/branch.model.js';
import * as settingsService from './settings.service.js';
import * as audit from './audit.service.js';
import { assertPlatformAdmin } from './access.service.js';
import { formatMoney, isFree } from '../utils/money.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { t } from '../locales/ar.js';

const DAY_MS = 86_400_000;

export const reference = (businessId, planId) => `PL-${businessId}-${planId}`;

// ── Admin: manage plans ─────────────────────────────────────────

export const listAll = () => planModel.list();
export const listPublic = () => planModel.list({ activeOnly: true });

export async function findForAdmin(admin, planId) {
  assertPlatformAdmin(admin);
  const plan = await planModel.findById(Number(planId));
  if (!plan) throw notFound();
  return plan;
}

export async function create(admin, data, ip) {
  assertPlatformAdmin(admin);
  return transaction(async (tx) => {
    const plan = await planModel.create(data, tx);
    await audit.log(tx, { actor: admin, action: 'plan.create', entityType: 'plan', entityId: plan.id, after: data, ip });
    return plan;
  });
}

export async function update(admin, planId, data, ip) {
  const plan = await findForAdmin(admin, planId);
  return transaction(async (tx) => {
    const updated = await planModel.update(plan.id, data, tx);
    await audit.log(tx, { actor: admin, action: 'plan.update', entityType: 'plan', entityId: plan.id, before: plan, after: data, ip });
    return updated;
  });
}

// ── Owner side ──────────────────────────────────────────────────

/** Everything the owner's plan page shows. */
export async function ownerStatus(owner) {
  const business = await businessModel.findById(owner.businessId);
  const [plans, current, pending, history, activeBranches] = await Promise.all([
    listPublic(),
    business.planId ? planModel.findById(business.planId) : null,
    planModel.pendingForBusiness(business.id),
    planModel.listForBusiness(business.id, 10),
    branchModel.countActiveByBusiness(business.id),
  ]);
  const live = businessModel.isLive(business);
  return {
    business,
    plans,
    current,
    live,
    expired: Boolean(business.planId && !live && business.isActive),
    pending,
    lastRejected: history.find((h) => h.request.status === 'rejected' && !pending) ?? null,
    history,
    activeBranches,
  };
}

/** Whish payment panel for a plan (same panel as appointment fees). */
export async function paymentPanel(owner, plan) {
  const settings = await settingsService.getSettings();
  const url = settings.whishPaymentUrl || null;
  const qrSvg = url ? await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null;
  return {
    url,
    qrSvg,
    amount: formatMoney(plan.price, plan.currency),
    reference: reference(owner.businessId, plan.id),
    subjectLabel: t('plans.planLabel'),
    subject: `${plan.name} — ${owner.businessName}`,
    feeTypeLabel: plan.durationDays ? t('plans.forDays', { days: plan.durationDays }) : t('plans.noExpiry'),
    action: `/owner/plan/${plan.id}/pay`,
    extraInstructions: settings.paymentInstructions,
  };
}

export async function planForOwner(planId) {
  const plan = await planModel.findById(Number(planId));
  if (!plan || !plan.isActive) throw notFound();
  return plan;
}

/**
 * Owner asks for a plan. Paid plans need the Whish transfer reference (+ optional proof)
 * and wait for the admin; free plans are activated at once.
 */
export async function requestPlan(owner, planId, { transactionRef } = {}, file = null, ip = null) {
  const plan = await planForOwner(planId);
  const free = isFree(plan.price);
  if (!free && !transactionRef?.trim()) throw badRequest(t('plans.transactionRefRequired'));

  try {
    return await transaction(async (tx) => {
      await businessModel.lock(owner.businessId, tx);
      const activeBranches = await branchModel.countActiveByBusiness(owner.businessId, tx);
      if (activeBranches > plan.maxBranches) throw badRequest(t('plans.tooManyBranches', { count: activeBranches, max: plan.maxBranches }));

      const request = await planModel.createRequest(
        {
          businessId: owner.businessId,
          planId: plan.id,
          requestedById: owner.id,
          amount: plan.price,
          currency: plan.currency,
          transactionRef: free ? null : transactionRef.trim(),
          proofPath: file?.relativePath ?? null,
          proofMime: file?.mime ?? null,
          proofSize: file?.size ?? null,
        },
        tx,
      );
      await audit.log(tx, {
        actor: owner,
        action: 'plan.request',
        entityType: 'plan_request',
        entityId: request.id,
        businessId: owner.businessId,
        after: { planId: plan.id, amount: plan.price, currency: plan.currency, transactionRef: request.transactionRef },
        ip,
      });
      if (free) return activate(tx, request, plan, null, ip);
      return request;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'plan_requests_one_pending')) throw conflict(t('plans.alreadyPending'));
    throw err;
  }
}

export async function cancelRequest(owner, requestId) {
  const request = await planModel.findRequest(Number(requestId));
  if (!request || request.businessId !== owner.businessId) throw notFound();
  const updated = await planModel.transitionRequest(request.id, ['pending'], { status: 'cancelled' });
  if (!updated) throw conflict(t('plans.notPending'));
  return updated;
}

// ── Platform admin: verify the payment, then approve or reject ──

export async function adminQueue() {
  const [pending, decided] = await Promise.all([
    planModel.listForAdmin({ status: 'pending' }),
    planModel.listForAdmin({ status: 'decided' }, 30),
  ]);
  return { pending, decided };
}

export const countPending = () => planModel.countPending();

/** Sets the plan on the business (inside the caller's transaction) and marks the request approved. */
async function activate(tx, request, plan, admin, ip) {
  const business = await businessModel.lock(request.businessId, tx);
  const activeBranches = await branchModel.countActiveByBusiness(business.id, tx);
  if (activeBranches > plan.maxBranches) throw conflict(t('plans.tooManyBranches', { count: activeBranches, max: plan.maxBranches }));

  const now = new Date();
  // Renewing the same plan early: the new period starts when the current one ends.
  const renewing = business.planId === plan.id && business.planExpiresAt && new Date(business.planExpiresAt) > now;
  const base = renewing ? new Date(business.planExpiresAt) : now;
  const planExpiresAt = plan.durationDays ? new Date(base.getTime() + plan.durationDays * DAY_MS) : null;
  await businessModel.update(
    business.id,
    { planId: plan.id, maxBranches: plan.maxBranches, planStartedAt: renewing ? business.planStartedAt : now, planExpiresAt },
    tx,
  );
  const approved = await planModel.transitionRequest(
    request.id,
    ['pending'],
    { status: 'approved', reviewedById: admin?.id ?? null, reviewedAt: now },
    tx,
  );
  if (!approved) throw conflict(t('plans.notPending'));
  await audit.log(tx, {
    actor: admin,
    action: admin ? 'plan.approve' : 'plan.activate_free',
    entityType: 'plan_request',
    entityId: request.id,
    businessId: business.id,
    before: { planId: business.planId, planExpiresAt: business.planExpiresAt },
    after: { planId: plan.id, maxBranches: plan.maxBranches, planExpiresAt },
    ip,
  });
  return approved;
}

export async function approve(admin, requestId, ip) {
  assertPlatformAdmin(admin);
  return transaction(async (tx) => {
    const request = await planModel.lockRequest(Number(requestId), tx);
    if (!request) throw notFound();
    if (request.status !== 'pending') throw conflict(t('plans.notPending'));
    const plan = await planModel.findById(request.planId, tx);
    return activate(tx, request, plan, admin, ip);
  });
}

export async function reject(admin, requestId, reason, ip) {
  assertPlatformAdmin(admin);
  return transaction(async (tx) => {
    const request = await planModel.lockRequest(Number(requestId), tx);
    if (!request) throw notFound();
    const updated = await planModel.transitionRequest(
      request.id,
      ['pending'],
      { status: 'rejected', reviewedById: admin.id, reviewedAt: new Date(), reviewNote: reason },
      tx,
    );
    if (!updated) throw conflict(t('plans.notPending'));
    await audit.log(tx, {
      actor: admin,
      action: 'plan.reject',
      entityType: 'plan_request',
      entityId: request.id,
      businessId: request.businessId,
      after: { reason },
      ip,
    });
    return updated;
  });
}

/** Proof file of a plan request: the platform admin or the requesting business's owner. */
export async function proofFile(user, requestId) {
  const request = await planModel.findRequest(Number(requestId));
  if (!request?.proofPath) throw notFound();
  const allowed = user.role === 'platform_admin' || (user.role === 'business_owner' && user.businessId === request.businessId);
  if (!allowed) throw notFound();
  const absolute = path.resolve(env.UPLOAD_DIR, request.proofPath);
  if (!absolute.startsWith(path.resolve(env.UPLOAD_DIR))) throw notFound();
  await fs.access(absolute).catch(() => {
    throw notFound();
  });
  return { absolute, mime: request.proofMime };
}

/** Admin creating a business directly: give it a plan without a payment request. */
export async function assignByAdmin(tx, admin, businessId, plan, ip) {
  const now = new Date();
  const planExpiresAt = plan.durationDays ? new Date(now.getTime() + plan.durationDays * DAY_MS) : null;
  await businessModel.update(businessId, { planId: plan.id, maxBranches: plan.maxBranches, planStartedAt: now, planExpiresAt }, tx);
  await audit.log(tx, {
    actor: admin,
    action: 'plan.assign',
    entityType: 'business',
    entityId: businessId,
    businessId,
    after: { planId: plan.id, planExpiresAt },
    ip,
  });
}
