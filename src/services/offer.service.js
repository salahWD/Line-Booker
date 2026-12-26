// A service the doctor offers a patient, from the booking page (client feedback rounds 1 and 2).
//
//   consultation (confirmed or completed) ──the doctor picks a service──▶ offer: proposed (patient notified)
//        │ patient: "I agree, choose a time" → books a free time of the offer's department and pays
//        │          the price (cash at the clinic or online; fixed when the offer was made) → accepted.
//        │          No clinic acceptance needed: the doctor asked for it.
//        │ patient: "No thanks" (after a confirmation)                            → declined
//        │ doctor:  withdraws it while nothing is booked                          → withdrawn
//   If the booking's hold runs out (or it is cancelled) the offer can be booked again.
//
// Services never appear on public pages: the only way to book one is this offer. The platform's
// commission (fixed with the offer, as platformFee) is paid by the clinic, never added to the price.
import { transaction, isUniqueViolation } from '../config/db.js';
import * as offerModel from '../models/offer.model.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as serviceModel from '../models/service.model.js';
import * as departmentModel from '../models/department.model.js';
import * as access from './access.service.js';
import * as audit from './audit.service.js';
import * as settings from './settings.service.js';
import * as notifications from './notification.service.js';
import { holdSlot, loadBookableDepartment } from './appointment.service.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';
import { formatMoney } from '../utils/money.js';
import { t } from '../locales/index.js';

const OPEN = ['proposed', 'accepted'];

/** The offer's money: the price the patient pays, the commission fixed with it, the clinic's share. */
export const priceOfOffer = (offer) => settings.priceOf(offer.price, offer.platformFee);

/**
 * The doctor sets the procedure for a patient after their visit. Either a procedure from the
 * company's list (its name, price and department are the defaults) or one written here.
 */
export async function propose(user, appointmentId, data, ip) {
  const consultation = await appointmentModel.findById(Number(appointmentId));
  await access.assertRecordAccess(user, consultation);
  if (!['confirmed', 'completed'].includes(consultation.status) || consultation.offerId) throw badRequest(t('offers.onlyAfterVisit'));

  let service = null;
  if (data.serviceId) {
    service = await serviceModel.findById(Number(data.serviceId));
    if (!service || service.businessId !== consultation.businessId || !service.isActive) throw badRequest(t('offers.invalidService'));
  }
  const name = data.name || service?.name;
  const price = data.price ?? service?.price;
  if (!name) throw badRequest(t('offers.nameRequired'));
  if (price == null) throw badRequest(t('offers.priceRequired'));
  const department = await departmentModel.findById(Number(data.departmentId ?? service?.departmentId ?? consultation.departmentId));
  if (!department || department.businessId !== consultation.businessId || !department.isActive) throw badRequest(t('services.invalidDepartment'));
  const fee = await settings.platformFee();

  try {
    return await transaction(async (tx) => {
      const offer = await offerModel.create(
        {
          businessId: department.businessId,
          branchId: department.branchId,
          departmentId: department.id,
          consultationId: consultation.id,
          customerId: consultation.customerId,
          serviceId: service?.id ?? null,
          name,
          details: data.details || service?.description || null,
          price: Number(price).toFixed(2),
          platformFee: Number(fee).toFixed(2),
          durationMinutes: data.durationMinutes ?? service?.durationMinutes ?? null,
          createdById: user.id,
        },
        tx,
      );
      await appointmentModel.addEvent(consultation.id, 'offer_proposed', user.id, { offerId: offer.id, name }, tx);
      await audit.log(tx, { actor: user, action: 'offer.propose', entityType: 'procedure_offer', entityId: offer.id, businessId: offer.businessId, after: { name, price: offer.price }, ip });
      const detail = await appointmentModel.findDetailById(consultation.id, tx);
      const link = notifications.absoluteUrl(`/me/offers/${offer.id}`);
      await notifications.asRecipient(detail.customerLanguage, () => notifications.notifyCustomer(tx, {
        userId: consultation.customerId,
        phone: detail.customerPhone,
        kind: 'offer_created',
        title: detail.businessName,
        body: notifications.message('offerCreated', { branch: detail.businessName, name, amount: formatMoney(priceOfOffer(offer).total, 'USD'), link }),
        link,
        appointmentId: consultation.id,
      }));
      return offer;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'procedure_offers_one_open')) throw conflict(t('offers.alreadyOpen'));
    throw err;
  }
}

/** The doctor takes the offer back, as long as no time is booked for it. */
export async function withdraw(user, offerId, ip) {
  const offer = await offerModel.findById(Number(offerId));
  await access.assertRecordAccess(user, offer);
  return transaction(async (tx) => {
    await offerModel.findByIdForUpdate(offer.id, tx);
    if ((await offerModel.bookingsFor([offer.id], tx))[offer.id]) throw conflict(t('offers.alreadyBooked'));
    const updated = await offerModel.transition(offer.id, OPEN, { status: 'withdrawn', decidedAt: new Date() }, tx);
    if (!updated) throw conflict(t('owner.alreadyHandled'));
    await appointmentModel.addEvent(offer.consultationId, 'offer_withdrawn', user.id, { offerId: offer.id }, tx);
    await audit.log(tx, { actor: user, action: 'offer.withdraw', entityType: 'procedure_offer', entityId: offer.id, businessId: offer.businessId, ip });
    return updated;
  });
}

async function customerOfferOrThrow(customer, offerId) {
  const detail = await offerModel.findDetail(Number(offerId));
  if (!detail || detail.offer.customerId !== customer.id) throw notFound();
  return detail;
}

/** The patient's page: the procedure, its price lines, and what they can do now. */
export async function customerView(customer, offerId) {
  const detail = await customerOfferOrThrow(customer, offerId);
  const { offer } = detail;
  const booking = (await offerModel.bookingsFor([offer.id]))[offer.id] ?? null;
  const consultation = await appointmentModel.findById(offer.consultationId);
  const open = OPEN.includes(offer.status) && !booking;
  return { ...detail, booking, consultationRef: consultation?.reference ?? null, price: priceOfOffer(offer), canBook: open, canDecline: open };
}

/** "I agree": hold a free time of the offer's department at the offer's price, then pay. */
export async function book(customer, offerId, { slotId, note }) {
  const { offer } = await customerOfferOrThrow(customer, offerId);
  if (!OPEN.includes(offer.status)) throw badRequest(t('offers.closed'));
  const { department, branch } = await loadBookableDepartment(offer.departmentId);

  const appointment = await holdSlot(
    customer,
    {
      department,
      branch,
      serviceId: offer.serviceId,
      serviceName: offer.name,
      price: priceOfOffer(offer),
      offerId: offer.id,
      // Locked first: two taps on "book" (or two tabs) cannot book the same offer twice.
      guard: async (tx) => {
        const locked = await offerModel.findByIdForUpdate(offer.id, tx);
        if (!OPEN.includes(locked.status)) throw badRequest(t('offers.closed'));
        if ((await offerModel.bookingsFor([offer.id], tx))[offer.id]) throw conflict(t('offers.alreadyBooked'));
        if (locked.status === 'proposed') await offerModel.transition(offer.id, ['proposed'], { status: 'accepted', decidedAt: new Date() }, tx);
      },
    },
    { slotId, note },
  );
  return appointment;
}

/** "No thanks" (the page asks for a confirmation first). */
export async function decline(customer, offerId, reason) {
  const { offer } = await customerOfferOrThrow(customer, offerId);
  return transaction(async (tx) => {
    await offerModel.findByIdForUpdate(offer.id, tx);
    if ((await offerModel.bookingsFor([offer.id], tx))[offer.id]) throw conflict(t('offers.alreadyBooked'));
    const updated = await offerModel.transition(offer.id, OPEN, { status: 'declined', declineReason: reason || null, decidedAt: new Date() }, tx);
    if (!updated) throw badRequest(t('offers.closed'));
    await appointmentModel.addEvent(offer.consultationId, 'offer_declined', customer.id, { offerId: offer.id }, tx);
    return updated;
  });
}

/** Open offers for the cards on "my bookings", with the booking made for each (if any). */
export async function openForCustomer(customer) {
  const list = await offerModel.listForCustomer(customer.id, { statuses: OPEN });
  const bookings = await offerModel.bookingsFor(list.map((r) => r.offer.id));
  return list
    .map((r) => ({ ...r, price: priceOfOffer(r.offer), booking: bookings[r.offer.id] ?? null }))
    .filter((r) => !r.booking || ['held'].includes(r.booking.status));
}

/** Company view of one visit: the offers made after it, with their bookings. */
export async function forConsultation(user, consultation) {
  await access.assertRecordAccess(user, consultation);
  const list = await offerModel.listForConsultation(consultation.id);
  const bookings = await offerModel.bookingsFor(list.map((o) => o.id));
  return list.map((offer) => ({ offer, price: priceOfOffer(offer), booking: bookings[offer.id] ?? null }));
}

/** The offer a booking came from (shown on the booking's pages). */
export async function offerOfAppointment(appointment) {
  return appointment.offerId ? offerModel.findById(appointment.offerId) : null;
}
