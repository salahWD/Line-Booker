// A company's services (what it sells, with a price in USD). Each one belongs to one of the
// company's departments: customers book a service by picking a free time of that department,
// and pay the service price + the platform fee.
import { transaction } from '../config/db.js';
import * as serviceModel from '../models/service.model.js';
import * as departmentModel from '../models/department.model.js';
import * as access from './access.service.js';
import * as audit from './audit.service.js';
import * as settings from './settings.service.js';
import { badRequest, notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

async function ownedDepartment(user, departmentId) {
  const department = await departmentModel.findById(Number(departmentId));
  if (!department || department.businessId !== user.businessId) throw badRequest(t('services.invalidDepartment'));
  return department;
}

export async function serviceForOwner(user, serviceId) {
  const service = await serviceModel.findById(Number(serviceId));
  if (!service) throw notFound();
  access.assertOwnerOf(user, service.businessId);
  return service;
}

/** The owner's list: every service with its department, the customer price and how often it was booked. */
export async function listForOwner(user) {
  access.assertOwnerOf(user, user.businessId);
  const [rows, fee] = await Promise.all([serviceModel.listByBusiness(user.businessId), settings.platformFee()]);
  const counts = await serviceModel.bookingCounts(rows.map((r) => r.service.id));
  return rows.map(({ service, departmentName }) => ({
    ...service,
    departmentName,
    price: settings.priceOf(service.price, fee),
    bookings: counts[service.id] ?? 0,
  }));
}

/** What customers see: bookable consultations with the price they pay (procedures stay private). */
export async function listForCustomers(businessId) {
  const [rows, fee] = await Promise.all([
    serviceModel.listByBusiness(businessId, { bookableOnly: true, kind: 'consultation' }),
    settings.platformFee(),
  ]);
  return rows.map(({ service, departmentName }) => ({ ...service, departmentName, price: settings.priceOf(service.price, fee) }));
}

/**
 * Services grouped by department, in display order: [{ name, services }]. A company with one
 * department gets one group (the page then shows no department titles).
 */
export function groupByDepartment(list) {
  const groups = [];
  for (const service of list) {
    const last = groups[groups.length - 1];
    if (last && last.departmentId === service.departmentId) last.services.push(service);
    else groups.push({ departmentId: service.departmentId, name: service.departmentName, services: [service] });
  }
  return groups;
}

/** The company's active procedures (the doctor picks one when setting a patient's procedure). */
export async function proceduresForOwner(user) {
  access.assertOwnerOf(user, user.businessId);
  const rows = await serviceModel.listByBusiness(user.businessId, { bookableOnly: true, kind: 'procedure' });
  return rows.map(({ service, departmentName }) => ({ ...service, departmentName }));
}

export async function create(user, data, ip) {
  access.assertOwnerOf(user, user.businessId);
  const department = await ownedDepartment(user, data.departmentId);
  return transaction(async (tx) => {
    const service = await serviceModel.create(
      { ...data, departmentId: department.id, branchId: department.branchId, businessId: department.businessId },
      tx,
    );
    await audit.log(tx, { actor: user, action: 'service.create', entityType: 'service', entityId: service.id, businessId: department.businessId, after: data, ip });
    return service;
  });
}

export async function update(user, serviceId, data, ip) {
  const service = await serviceForOwner(user, serviceId);
  const department = await ownedDepartment(user, data.departmentId);
  return transaction(async (tx) => {
    const updated = await serviceModel.update(service.id, { ...data, departmentId: department.id, branchId: department.branchId }, tx);
    const changes = audit.diff(service, data);
    if (Object.keys(changes.after).length) {
      await audit.log(tx, { actor: user, action: 'service.update', entityType: 'service', entityId: service.id, businessId: service.businessId, ...changes, ip });
    }
    return updated;
  });
}

/**
 * Deletes a service nobody booked yet. A booked service is only hidden (its bookings keep
 * pointing at it). Returns 'deleted' or 'hidden'.
 */
export async function remove(user, serviceId, ip) {
  const service = await serviceForOwner(user, serviceId);
  const booked = (await serviceModel.bookingCounts([service.id]))[service.id] ?? 0;
  return transaction(async (tx) => {
    if (booked) await serviceModel.update(service.id, { isActive: false }, tx);
    else await serviceModel.remove(service.id, tx);
    await audit.log(tx, {
      actor: user,
      action: booked ? 'service.hide' : 'service.delete',
      entityType: 'service',
      entityId: service.id,
      businessId: service.businessId,
      before: { name: service.name, price: service.price },
      ip,
    });
    return booked ? 'hidden' : 'deleted';
  });
}
