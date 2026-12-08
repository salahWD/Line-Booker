// Company isolation: the single place that decides what a staff account may touch.
// Everything that loads data for owners and admins goes through these helpers.
//
//   platform_admin   → every company
//   business_owner   → their own company only (its place, departments, services, appointments)
//
// A record outside the user's scope is reported as "not found" (404), never 403,
// so IDs of other companies cannot be discovered by guessing.
import * as branchModel from '../models/branch.model.js';
import * as departmentModel from '../models/department.model.js';
import { notFound, forbidden } from '../utils/errors.js';

/** Company-place IDs the user can manage, or null meaning "all" (platform admin). */
export async function accessibleBranchIds(user) {
  if (user.role === 'platform_admin') return null;
  if (user.role === 'business_owner') {
    const branches = await branchModel.listByBusiness(user.businessId);
    return branches.map((b) => b.id);
  }
  return [];
}

/** Can the user manage records of this company? */
export function canAccessBusiness(user, businessId) {
  if (user?.role === 'platform_admin') return true;
  return user?.role === 'business_owner' && businessId != null && businessId === user.businessId;
}

/** Throws unless the record (anything with a businessId) is within the user's scope. */
export async function assertRecordAccess(user, record) {
  if (!record || !canAccessBusiness(user, record.businessId)) throw notFound();
}

/** Returns { department, branch } if the user may manage this department. */
export async function getDepartmentForOwner(user, departmentId) {
  const found = await departmentModel.findWithBranch(Number(departmentId));
  if (!found || !canAccessBusiness(user, found.department.businessId)) throw notFound();
  return found;
}

/** Owner-only actions (settings, services, reports). Admins are allowed too. */
export function assertOwnerOf(user, businessId) {
  if (user.role === 'platform_admin') return;
  if (user.role !== 'business_owner' || user.businessId !== businessId) throw notFound();
}

export function assertPlatformAdmin(user) {
  if (user?.role !== 'platform_admin') throw forbidden();
}
