// Notes on appointments, with server-enforced visibility:
//   customer → written by the customer; visible to the customer and the company
//   internal → written by the company; company only — never returned to customer pages
//   shared   → written by the company; visible to the customer
import * as noteModel from '../models/note.model.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as access from './access.service.js';
import { badRequest, notFound } from '../utils/errors.js';
import { t } from '../locales/index.js';

export const CUSTOMER_VISIBLE_KINDS = ['customer', 'shared'];
export const STAFF_KINDS = ['internal', 'shared'];

/** A customer adds a note to their own appointment. The kind is always "customer". */
export async function addCustomerNote(customer, appointmentId, body) {
  const appointment = await appointmentModel.findById(Number(appointmentId));
  if (!appointment || appointment.customerId !== customer.id) throw notFound();
  return noteModel.create({
    businessId: appointment.businessId,
    branchId: appointment.branchId,
    appointmentId: appointment.id,
    authorId: customer.id,
    kind: 'customer',
    body,
  });
}

/** The company adds an internal or shared note — only on its own appointments. */
export async function addStaffNote(user, appointmentId, noteKind, body) {
  if (!STAFF_KINDS.includes(noteKind)) throw badRequest(t('validation.noteKind'));
  const appointment = await appointmentModel.findById(Number(appointmentId));
  await access.assertRecordAccess(user, appointment);
  return noteModel.create({
    businessId: appointment.businessId,
    branchId: appointment.branchId,
    appointmentId: appointment.id,
    authorId: user.id,
    kind: noteKind,
    body,
  });
}
