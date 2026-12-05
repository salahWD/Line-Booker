// Businesses: owners register them themselves (then pick a plan), the platform admin can also
// create them directly, suspend/activate them, and owners edit their company profile and link.
import { transaction, isUniqueViolation } from '../config/db.js';
import * as businessModel from '../models/business.model.js';
import * as userModel from '../models/user.model.js';
import * as planModel from '../models/plan.model.js';
import * as planService from './plan.service.js';
import * as audit from './audit.service.js';
import { hashPassword } from './auth.service.js';
import { assertPlatformAdmin, assertOwnerOf } from './access.service.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { t } from '../locales/ar.js';

/** Turns a unique-index clash into a message saying which value is taken. */
function takenError(err) {
  const message = String(err.sqlMessage ?? err.message ?? '');
  if (message.includes('businesses_slug')) return conflict(t('register.slugTaken'));
  if (message.includes('users_email')) return conflict(t('register.emailTaken'));
  if (message.includes('users_phone')) return conflict(t('register.phoneTaken'));
  return conflict('الرابط المختصر أو البريد الإلكتروني أو الهاتف مستخدم مسبقاً.');
}

/**
 * Self-service sign-up: creates the business (no plan yet, so nothing is public) and its
 * owner account. The owner is then logged in and sent to choose a plan.
 */
export async function register({ companyName, slug, ownerName, email, phone, password }, ip) {
  const passwordHash = await hashPassword(password);
  try {
    return await transaction(async (tx) => {
      const business = await businessModel.create({ name: companyName, slug, phone: phone || null }, tx);
      const owner = await userModel.create(
        { role: 'business_owner', name: ownerName, email, phone: phone || null, passwordHash, businessId: business.id },
        tx,
      );
      await audit.log(tx, {
        actor: owner,
        action: 'business.register',
        entityType: 'business',
        entityId: business.id,
        businessId: business.id,
        after: { name: companyName, slug, email },
        ip,
      });
      return { business, owner };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw takenError(err);
    throw err;
  }
}

/** Owner edits the company name, description and custom link. */
export async function updateCompany(owner, data, ip) {
  assertOwnerOf(owner, owner.businessId);
  const business = await businessModel.findById(owner.businessId);
  try {
    return await transaction(async (tx) => {
      const updated = await businessModel.update(business.id, data, tx);
      const changes = audit.diff(business, data);
      if (Object.keys(changes.after).length) {
        await audit.log(tx, { actor: owner, action: 'business.update', entityType: 'business', entityId: business.id, ...changes, ip });
      }
      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw takenError(err);
    throw err;
  }
}

export const findForOwner = (owner) => businessModel.findById(owner.businessId);

export async function createWithOwner(admin, { name, slug, phone, ownerName, ownerEmail, ownerPhone, ownerPassword, planId }, ip) {
  assertPlatformAdmin(admin);
  const plan = planId ? await planModel.findById(planId) : null;
  if (planId && !plan) throw badRequest(t('plans.unknown'));
  const passwordHash = await hashPassword(ownerPassword);
  try {
    return await transaction(async (tx) => {
      const business = await businessModel.create({ name, slug, phone: phone || null }, tx);
      const owner = await userModel.create(
        { role: 'business_owner', name: ownerName, email: ownerEmail.toLowerCase(), phone: ownerPhone || null, passwordHash, businessId: business.id },
        tx,
      );
      await audit.log(tx, {
        actor: admin,
        action: 'business.create',
        entityType: 'business',
        entityId: business.id,
        businessId: business.id,
        after: { name, slug, ownerEmail, ownerId: owner.id },
        ip,
      });
      if (plan) await planService.assignByAdmin(tx, admin, business.id, plan, ip);
      return business;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw takenError(err);
    throw err;
  }
}

export async function setActive(admin, businessId, isActive, ip) {
  assertPlatformAdmin(admin);
  const business = await businessModel.findById(Number(businessId));
  if (!business) throw notFound();
  return transaction(async (tx) => {
    const updated = await businessModel.update(business.id, { isActive }, tx);
    await audit.log(tx, {
      actor: admin,
      action: isActive ? 'business.activate' : 'business.suspend',
      entityType: 'business',
      entityId: business.id,
      businessId: business.id,
      before: { isActive: business.isActive },
      after: { isActive },
      ip,
    });
    return updated;
  });
}

export const list = () => businessModel.listWithStats();
