// The company's place of business: one per company (a `branches` row, created with the company).
// Owners manage its booking rules, opening hours, holidays and its departments here.
// Customers never see the word "branch": to them it is simply the company.
import { transaction } from '../config/db.js';
import { env } from '../config/env.js';
import * as branchModel from '../models/branch.model.js';
import * as businessModel from '../models/business.model.js';
import * as departmentModel from '../models/department.model.js';
import * as access from './access.service.js';
import * as audit from './audit.service.js';
import { randomToken } from '../utils/codes.js';
import { notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

// A new company opens Monday–Saturday, 09:00–17:00, until the owner sets its real hours.
const DEFAULT_HOURS = [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openTime: '09:00', closeTime: '17:00' }));

/** A free internal name for the site (the company link name, or that plus a suffix). */
async function siteSlug(companySlug, tx) {
  let slug = companySlug;
  while (await branchModel.findBySlug(slug, tx)) slug = `${companySlug}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
  return slug;
}

/**
 * Creates a new company's site inside the caller's transaction: the place itself, default
 * opening hours and one department, ready for services and free times.
 */
export async function createSite(tx, business) {
  const branch = await branchModel.create(
    {
      businessId: business.id,
      name: business.name,
      slug: await siteSlug(business.slug, tx),
      city: '',
      timezone: env.DEFAULT_TIMEZONE,
    },
    tx,
  );
  await branchModel.replaceHours(branch.id, DEFAULT_HOURS, tx);
  await departmentModel.create({ businessId: business.id, branchId: branch.id, name: t('site.defaultDepartment') }, tx);
  return branch;
}

/**
 * The site of the user's own company (owners). A company created before
 * "one company = one place" may have none yet: it is created on first use.
 */
export async function siteFor(user) {
  const branch = await branchModel.findForBusiness(user.businessId);
  if (branch) return branch;
  const business = await businessModel.findById(user.businessId);
  if (!business) throw notFound();
  return transaction(async (tx) => {
    await businessModel.lock(business.id, tx); // two first visits at once create one site
    return (await branchModel.findForBusiness(business.id, tx)) ?? createSite(tx, business);
  });
}

async function ownedSite(user) {
  access.assertOwnerOf(user, user.businessId);
  return siteFor(user);
}

/** Everything the owner's settings page shows. */
export async function settingsData(user) {
  const branch = await ownedSite(user);
  const today = new Date().toISOString().slice(0, 10);
  const [hours, holidays] = await Promise.all([branchModel.listHours(branch.id), branchModel.listHolidays(branch.id, today)]);
  return { branch, hours, holidays };
}

/** Booking rules and time zone. */
export async function updateSettings(user, data, ip) {
  const branch = await ownedSite(user);
  return transaction(async (tx) => {
    const updated = await branchModel.update(branch.id, data, tx);
    const changes = audit.diff(branch, data);
    if (Object.keys(changes.after).length) {
      await audit.log(tx, { actor: user, action: 'site.update', entityType: 'branch', entityId: branch.id, businessId: branch.businessId, ...changes, ip });
    }
    return updated;
  });
}

export async function setHours(user, rows, ip) {
  const branch = await ownedSite(user);
  return transaction(async (tx) => {
    await branchModel.replaceHours(branch.id, rows, tx);
    await audit.log(tx, { actor: user, action: 'site.hours', entityType: 'branch', entityId: branch.id, businessId: branch.businessId, after: { rows }, ip });
  });
}

export async function addHoliday(user, date, reason) {
  const branch = await ownedSite(user);
  await branchModel.addHoliday(branch.id, date, reason || null);
}

export async function removeHoliday(user, holidayId) {
  const branch = await ownedSite(user);
  await branchModel.removeHoliday(branch.id, Number(holidayId));
}

// ── Departments ────────────────────────────────────────────────

/** The owner's departments with how many services and free places each has. */
export async function listDepartments(user) {
  const branch = await siteFor(user);
  const rows = await departmentModel.listWithCounts(branch.businessId);
  return { branch, departments: rows.map((r) => ({ ...r.department, serviceCount: r.services, freeAhead: r.freeAhead })) };
}

export async function departmentForOwner(user, departmentId) {
  const found = await access.getDepartmentForOwner(user, departmentId);
  access.assertOwnerOf(user, found.department.businessId);
  return found;
}

export async function createDepartment(user, data, ip) {
  const branch = await ownedSite(user);
  return transaction(async (tx) => {
    const department = await departmentModel.create({ ...data, branchId: branch.id, businessId: branch.businessId }, tx);
    await audit.log(tx, { actor: user, action: 'department.create', entityType: 'department', entityId: department.id, businessId: branch.businessId, after: data, ip });
    return department;
  });
}

export async function updateDepartment(user, departmentId, data, ip) {
  const { department } = await departmentForOwner(user, departmentId);
  return transaction(async (tx) => {
    const updated = await departmentModel.update(department.id, data, tx);
    const changes = audit.diff(department, data);
    if (Object.keys(changes.after).length) {
      await audit.log(tx, { actor: user, action: 'department.update', entityType: 'department', entityId: department.id, businessId: department.businessId, ...changes, ip });
    }
    return updated;
  });
}
