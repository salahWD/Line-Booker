// Companies: owners register them themselves (free, every feature; the platform admin approves
// them before they appear), the admin can also create them directly and suspend/activate them. Owners edit the public profile
// (site.com/<company>): name, link, category, description, contacts, location, logo, cover, photos.
import { transaction, isUniqueViolation } from '../config/db.js';
import * as businessModel from '../models/business.model.js';
import * as branchModel from '../models/branch.model.js';
import * as userModel from '../models/user.model.js';
import * as siteService from './site.service.js';
import * as audit from './audit.service.js';
import { hashPassword } from './auth.service.js';
import { assertPlatformAdmin, assertOwnerOf } from './access.service.js';
import { removeMedia } from '../middleware/media.js';
import { MAX_PROFILE_PHOTOS } from '../config/constants.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

/** Turns a unique-index clash into a message saying which value is taken. */
function takenError(err) {
  const message = String(err.sqlMessage ?? err.message ?? '');
  if (message.includes('businesses_slug')) return conflict(t('register.slugTaken'));
  if (message.includes('users_email')) return conflict(t('register.emailTaken'));
  if (message.includes('users_phone')) return conflict(t('register.phoneTaken'));
  return conflict(t('validation.accountTaken'));
}

/**
 * Self-service sign-up: creates the company (not approved yet, so nothing is public), its place
 * of business with one department, and its owner account. The owner can set everything up at once;
 * the company appears in search once the platform admin approves it.
 */
export async function register({ companyName, slug, category, ownerName, email, phone, password }, ip) {
  const passwordHash = await hashPassword(password);
  try {
    return await transaction(async (tx) => {
      const business = await businessModel.create({ name: companyName, slug, category: category || null, phone: phone || null }, tx);
      await siteService.createSite(tx, business);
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

export const findForOwner = (owner) => businessModel.findById(owner.businessId);

/** Everything the owner's profile editor shows. */
export async function profileFor(owner) {
  assertOwnerOf(owner, owner.businessId);
  const [business, branch, photos] = await Promise.all([
    businessModel.findById(owner.businessId),
    siteService.siteFor(owner),
    businessModel.listPhotos(owner.businessId),
  ]);
  if (!business || !branch) throw notFound();
  return { business, branch, photos };
}

const SITE_FIELDS = ['city', 'address', 'latitude', 'longitude'];

/**
 * Owner saves the profile. Company fields go to the company; the address and map pin go to its
 * place of business, whose name follows the company name.
 */
export async function updateProfile(owner, data, ip) {
  const { business, branch } = await profileFor(owner);
  const siteData = Object.fromEntries(SITE_FIELDS.map((key) => [key, data[key]]));
  const companyData = Object.fromEntries(Object.entries(data).filter(([key]) => !SITE_FIELDS.includes(key)));
  try {
    return await transaction(async (tx) => {
      const updated = await businessModel.update(business.id, companyData, tx);
      await branchModel.update(branch.id, { ...siteData, name: companyData.name }, tx);
      const changes = audit.diff({ ...business, ...Object.fromEntries(SITE_FIELDS.map((k) => [k, branch[k]])) }, data);
      if (Object.keys(changes.after).length) {
        await audit.log(tx, { actor: owner, action: 'business.update', entityType: 'business', entityId: business.id, businessId: business.id, ...changes, ip });
      }
      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw takenError(err);
    throw err;
  }
}

/** Sets the logo or the cover (`kind`), deleting the previous file. `fileName` null removes it. */
export async function setImage(owner, kind, fileName, ip) {
  const column = { logo: 'logoPath', cover: 'coverPath' }[kind];
  if (!column) throw notFound();
  const { business } = await profileFor(owner);
  await transaction(async (tx) => {
    await businessModel.update(business.id, { [column]: fileName }, tx);
    await audit.log(tx, { actor: owner, action: `business.${kind}`, entityType: 'business', entityId: business.id, businessId: business.id, after: { [column]: fileName }, ip });
  });
  await removeMedia(business[column]);
}

/** Adds photos to the profile grid (at most MAX_PROFILE_PHOTOS in all). */
export async function addPhotos(owner, fileNames) {
  assertOwnerOf(owner, owner.businessId);
  if (!fileNames.length) throw badRequest(t('media.noFile'));
  await transaction(async (tx) => {
    await businessModel.lock(owner.businessId, tx); // two uploads at once cannot pass the limit together
    const existing = await businessModel.countPhotos(owner.businessId, tx);
    if (existing + fileNames.length > MAX_PROFILE_PHOTOS) throw badRequest(t('media.photoLimit', { max: MAX_PROFILE_PHOTOS }));
    await businessModel.addPhotos(owner.businessId, fileNames, tx);
  });
}

export async function removePhoto(owner, photoId) {
  assertOwnerOf(owner, owner.businessId);
  const photo = await businessModel.removePhoto(owner.businessId, Number(photoId));
  if (!photo) throw notFound();
  await removeMedia(photo.path);
}

export async function createWithOwner(admin, { name, slug, category, phone, ownerName, ownerEmail, ownerPhone, ownerPassword }, ip) {
  assertPlatformAdmin(admin);
  const passwordHash = await hashPassword(ownerPassword);
  try {
    return await transaction(async (tx) => {
      // A company the admin creates is approved at once.
      const business = await businessModel.create({ name, slug, category: category || null, phone: phone || null, approvedAt: new Date() }, tx);
      await siteService.createSite(tx, business);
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

/** Platform admin: the company may appear in search and take bookings. */
export async function approve(admin, businessId, ip) {
  assertPlatformAdmin(admin);
  const business = await businessModel.findById(Number(businessId));
  if (!business) throw notFound();
  if (business.approvedAt) throw conflict(t('admin.alreadyApproved'));
  return transaction(async (tx) => {
    const updated = await businessModel.update(business.id, { approvedAt: new Date() }, tx);
    await audit.log(tx, { actor: admin, action: 'business.approve', entityType: 'business', entityId: business.id, businessId: business.id, after: { approved: true }, ip });
    return updated;
  });
}

export const list = () => businessModel.listWithStats();
