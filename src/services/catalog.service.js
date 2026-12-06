// A company's services (what it sells, with a price in USD). Each one is served in one of the
// company's lines: customers book a service by picking a free time of that line, and pay the
// service price + the platform fee. Taking a number stays free and needs no service.
import { transaction } from '../config/db.js';
import * as serviceModel from '../models/service.model.js';
import * as lineModel from '../models/line.model.js';
import * as access from './access.service.js';
import * as audit from './audit.service.js';
import * as settings from './settings.service.js';
import { badRequest, notFound } from '../utils/errors.js';
import { t } from '../locales/ar.js';

async function ownedLine(user, lineId) {
  const line = await lineModel.findById(Number(lineId));
  if (!line || line.businessId !== user.businessId) throw badRequest(t('services.invalidLine'));
  return line;
}

export async function serviceForOwner(user, serviceId) {
  const service = await serviceModel.findById(Number(serviceId));
  if (!service) throw notFound();
  access.assertOwnerOf(user, service.businessId);
  return service;
}

/** The owner's list: every service with its line, the customer price and how often it was booked. */
export async function listForOwner(user) {
  access.assertOwnerOf(user, user.businessId);
  const [rows, fee] = await Promise.all([serviceModel.listByBusiness(user.businessId), settings.platformFee()]);
  const counts = await serviceModel.bookingCounts(rows.map((r) => r.service.id));
  return rows.map(({ service, lineName }) => ({
    ...service,
    lineName,
    price: settings.priceOf(service.price, fee),
    bookings: counts[service.id] ?? 0,
  }));
}

/** What customers see: bookable services with the price they pay. */
export async function listForCustomers(businessId) {
  const [rows, fee] = await Promise.all([serviceModel.listByBusiness(businessId, { bookableOnly: true }), settings.platformFee()]);
  return rows.map(({ service, lineName }) => ({ ...service, lineName, price: settings.priceOf(service.price, fee) }));
}

export async function create(user, data, ip) {
  access.assertOwnerOf(user, user.businessId);
  const line = await ownedLine(user, data.lineId);
  return transaction(async (tx) => {
    const service = await serviceModel.create({ ...data, lineId: line.id, branchId: line.branchId, businessId: line.businessId }, tx);
    await audit.log(tx, { actor: user, action: 'service.create', entityType: 'service', entityId: service.id, businessId: line.businessId, after: data, ip });
    return service;
  });
}

export async function update(user, serviceId, data, ip) {
  const service = await serviceForOwner(user, serviceId);
  const line = await ownedLine(user, data.lineId);
  return transaction(async (tx) => {
    const updated = await serviceModel.update(service.id, { ...data, lineId: line.id, branchId: line.branchId }, tx);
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
