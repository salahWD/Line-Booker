// Procedures the doctor sets for a patient after a visit (procedure_offers).
import { and, eq, desc, inArray } from 'drizzle-orm';
import { procedureOffers, appointments, businesses, departments, branches } from './schema/index.js';
import { exec, one, insertOne, updateOne } from './db-helpers.js';

/** Bookings of an offer that count as "the procedure is booked": waiting for payment, booked or done. */
export const BOOKED_STATUSES = ['held', 'pending', 'confirmed', 'completed', 'no_show'];

export async function create(data, tx) {
  return insertOne(procedureOffers, data, tx);
}

export async function findById(id, tx) {
  return one(await exec(tx).select().from(procedureOffers).where(eq(procedureOffers.id, id)));
}

/** Locks the offer for the rest of the transaction (booking it, declining it, withdrawing it). */
export async function findByIdForUpdate(id, tx) {
  return one(await tx.select().from(procedureOffers).where(eq(procedureOffers.id, id)).for('update'));
}

/** Status change guarded by the current status; null when someone else changed it first. */
export async function transition(id, from, data, tx) {
  return updateOne(procedureOffers, id, data, tx, inArray(procedureOffers.status, from));
}

const withCompany = {
  offer: procedureOffers,
  businessName: businesses.name,
  businessSlug: businesses.slug,
  businessLogo: businesses.logoPath,
  departmentName: departments.name,
  timezone: branches.timezone,
};

function companyQuery(tx) {
  return exec(tx)
    .select(withCompany)
    .from(procedureOffers)
    .innerJoin(businesses, eq(businesses.id, procedureOffers.businessId))
    .innerJoin(departments, eq(departments.id, procedureOffers.departmentId))
    .innerJoin(branches, eq(branches.id, procedureOffers.branchId));
}

export async function findDetail(id, tx) {
  return one(await companyQuery(tx).where(eq(procedureOffers.id, id)));
}

/** A patient's offers, newest first (open ones are the cards on "my bookings"). */
export async function listForCustomer(customerId, { statuses } = {}, tx) {
  const conditions = [eq(procedureOffers.customerId, customerId)];
  if (statuses) conditions.push(inArray(procedureOffers.status, statuses));
  return companyQuery(tx).where(and(...conditions)).orderBy(desc(procedureOffers.createdAt)).limit(50);
}

/** Offers made after one visit, newest first. */
export async function listForConsultation(consultationId, tx) {
  return exec(tx)
    .select()
    .from(procedureOffers)
    .where(eq(procedureOffers.consultationId, consultationId))
    .orderBy(desc(procedureOffers.createdAt));
}

/** The latest booking of each offer that holds or used a time (see BOOKED_STATUSES). */
export async function bookingsFor(offerIds, tx) {
  if (!offerIds.length) return {};
  const list = await exec(tx)
    .select({ id: appointments.id, offerId: appointments.offerId, reference: appointments.reference, status: appointments.status, paymentStatus: appointments.paymentStatus, startsAt: appointments.startsAt, localDate: appointments.localDate, localTime: appointments.localTime })
    .from(appointments)
    .where(and(inArray(appointments.offerId, offerIds), inArray(appointments.status, BOOKED_STATUSES)))
    .orderBy(desc(appointments.createdAt));
  const byOffer = {};
  for (const row of list) byOffer[row.offerId] ??= row;
  return byOffer;
}
