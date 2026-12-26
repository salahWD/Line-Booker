// Booking a date with a company:
//   departments → services (what is sold, with a price) and appointment_slots (free times)
//   appointments (+ their events and the customer's online payment attempts)
// plus notes and reviews that attach to appointments.
//
// MySQL has no partial unique indexes, so "only one ACTIVE row" rules use a generated
// column that is 1 while the row is active and NULL otherwise (unique indexes ignore NULLs).
import { sql } from 'drizzle-orm';
import {
  mysqlTable, int, bigint, text, varchar, boolean, decimal, date, time, smallint, tinyint,
  index, uniqueIndex, unique, check, foreignKey,
} from 'drizzle-orm/mysql-core';
import { id, ts, createdAt, updatedAt, json } from './columns.js';
import { users, businesses, branches } from './core.js';
import {
  appointmentStatusEnum, paymentStatusEnum, paymentAttemptStatusEnum, currencyEnum, feeTypeEnum, noteKindEnum,
  serviceKindEnum, offerStatusEnum, changeRequestTypeEnum, changeRequestStatusEnum, paymentMethodEnum,
} from './enums.js';

// Every row below carries businessId + branchId + departmentId. One composite FK to
// `departments` guarantees the three always agree, which keeps business isolation simple.
const departmentRef = (name, t) =>
  foreignKey({
    name,
    columns: [t.departmentId, t.branchId, t.businessId],
    foreignColumns: [departments.id, departments.branchId, departments.businessId],
  });

/** 1 while the row is active, NULL otherwise — used by the "one active row" unique indexes. */
const activeFlag = (condition) => tinyint().generatedAlwaysAs(sql.raw(`(case when ${condition} then 1 end)`), { mode: 'stored' });

// ─── Departments ─────────────────────────────────────────────────────────────

/**
 * A department of the company (e.g. "عيادة الأطفال", "المختبر"). It owns the free appointment
 * times; every service belongs to one, so two services of the same doctor share one calendar.
 * A new company gets one department; a single clinic never needs another.
 */
export const departments = mysqlTable(
  'departments',
  {
    id: id(),
    businessId: int().notNull(),
    branchId: int().notNull(),
    name: varchar({ length: 160 }).notNull(),
    description: text(),
    // What a consultation (the diagnostic visit) costs in this department (USD). Customers book
    // only consultations; the doctor offers services afterwards (procedure_offers).
    consultationPrice: decimal({ precision: 12, scale: 2 }).notNull().default('0'),
    sortOrder: smallint().notNull().default(0),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('departments_price_non_negative', sql`${t.consultationPrice} >= 0`),
    foreignKey({ name: 'departments_branch_fk', columns: [t.branchId, t.businessId], foreignColumns: [branches.id, branches.businessId] }),
    unique('departments_id_branch_business_uq').on(t.id, t.branchId, t.businessId),
    index('departments_branch_idx').on(t.branchId),
  ],
);

// ─── Services ────────────────────────────────────────────────────────────────

/**
 * What a company sells, with its price (USD). Each service belongs to one department: booking a
 * service means picking a free time of that department. The customer pays price + the platform fee.
 * kind = consultation → public, booked by customers; procedure → private, the doctor offers it to a
 * patient after a visit (procedure_offers).
 */
export const services = mysqlTable(
  'services',
  {
    id: id(),
    businessId: int().notNull(),
    branchId: int().notNull(),
    departmentId: int().notNull(),
    kind: serviceKindEnum().notNull().default('consultation'),
    name: varchar({ length: 120 }).notNull(),
    description: text(),
    price: decimal({ precision: 12, scale: 2 }).notNull().default('0'),
    durationMinutes: smallint(), // shown to customers; null = not shown
    sortOrder: smallint().notNull().default(0),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    departmentRef('services_department_fk', t),
    check('services_price_non_negative', sql`${t.price} >= 0`),
    index('services_business_idx').on(t.businessId, t.isActive),
  ],
);

// ─── Appointments ────────────────────────────────────────────────────────────

/** A bookable time slot that the owner marked as free. */
export const appointmentSlots = mysqlTable(
  'appointment_slots',
  {
    id: id(),
    businessId: int().notNull(),
    branchId: int().notNull(),
    departmentId: int().notNull(),
    startsAt: ts().notNull(),
    localDate: date({ mode: 'string' }).notNull(), // company-local calendar day
    localTime: time().notNull(), // company-local start time
    durationMinutes: smallint().notNull(),
    capacity: smallint().notNull().default(1),
    // Number of held/confirmed appointments on this slot. Only changed by conditional UPDATEs.
    reservedCount: smallint().notNull().default(0),
    isOpen: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    departmentRef('slots_department_fk', t),
    unique('slots_department_start_uq').on(t.departmentId, t.startsAt),
    check('slots_capacity_positive', sql`${t.capacity} >= 1`),
    check('slots_reserved_non_negative', sql`${t.reservedCount} >= 0`),
    index('slots_department_day_idx').on(t.departmentId, t.localDate),
  ],
);

export const appointments = mysqlTable(
  'appointments',
  {
    id: id(),
    reference: varchar({ length: 12 }).notNull().unique(),
    slotId: int().notNull().references(() => appointmentSlots.id),
    businessId: int().notNull(),
    branchId: int().notNull(),
    departmentId: int().notNull(),
    customerId: int().notNull().references(() => users.id),
    startsAt: ts().notNull(),
    localDate: date({ mode: 'string' }).notNull(),
    localTime: time().notNull(),
    status: appointmentStatusEnum().notNull().default('held'),
    holdExpiresAt: ts(),
    // The service booked and its price snapshot: later price changes never affect this booking.
    // amountDue = servicePrice + platformFee (the platform's share).
    serviceId: int().references(() => services.id),
    serviceName: varchar({ length: 120 }),
    servicePrice: decimal({ precision: 12, scale: 2 }).notNull().default('0'),
    platformFee: decimal({ precision: 12, scale: 2 }).notNull().default('0'),
    amountDue: decimal({ precision: 12, scale: 2 }).notNull(),
    currency: currencyEnum().notNull(),
    feeType: feeTypeEnum().notNull(),
    paymentStatus: paymentStatusEnum().notNull(),
    paymentMethod: paymentMethodEnum(), // null until the customer chooses (or nothing to pay)
    paymentConfirmedById: int().references(() => users.id),
    paymentConfirmedAt: ts(),
    customerNote: text(),
    // Set when this booking is a procedure the doctor offered after a visit (procedure_offers).
    offerId: int().references(() => procedureOffers.id),
    // Refund of a paid booking that was cancelled (payment status refund_due → refunded).
    refundRef: varchar({ length: 80 }),
    refundedById: int().references(() => users.id),
    refundedAt: ts(),
    cancelReason: text(),
    cancelledById: int().references(() => users.id),
    cancelledAt: ts(),
    confirmedAt: ts(),
    completedAt: ts(),
    noShowAt: ts(),
    expiredAt: ts(),
    reminderSentAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    activeFlag: activeFlag(`status in ('held', 'pending', 'confirmed')`),
  },
  (t) => [
    departmentRef('appointments_department_fk', t),
    // One active appointment per customer, per department, per day.
    uniqueIndex('appointments_one_active_per_day').on(t.customerId, t.departmentId, t.localDate, t.activeFlag),
    index('appointments_branch_day_idx').on(t.branchId, t.localDate),
    index('appointments_status_hold_idx').on(t.status, t.holdExpiresAt),
    index('appointments_customer_idx').on(t.customerId),
    index('appointments_business_status_idx').on(t.businessId, t.status),
    index('appointments_offer_idx').on(t.offerId),
    index('appointments_payment_status_idx').on(t.paymentStatus),
  ],
);

/**
 * A procedure the doctor sets for a patient after a visit (the consultation, status completed).
 * The patient accepts by booking a time of `departmentId` and paying `price + platformFee`
 * (both fixed when the offer is made), or declines. Never shown on public pages.
 * One open offer (proposed or accepted) per visit.
 */
export const procedureOffers = mysqlTable(
  'procedure_offers',
  {
    id: id(),
    businessId: int().notNull(),
    branchId: int().notNull(),
    departmentId: int().notNull(), // where the procedure's free times come from
    consultationId: int().notNull().references(() => appointments.id),
    customerId: int().notNull().references(() => users.id),
    serviceId: int().references(() => services.id), // the procedure from the company's list, if any
    name: varchar({ length: 120 }).notNull(),
    details: text(),
    price: decimal({ precision: 12, scale: 2 }).notNull(),
    platformFee: decimal({ precision: 12, scale: 2 }).notNull(),
    durationMinutes: smallint(),
    status: offerStatusEnum().notNull().default('proposed'),
    createdById: int().notNull().references(() => users.id),
    declineReason: text(),
    decidedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    openFlag: activeFlag(`status in ('proposed', 'accepted')`),
  },
  (t) => [
    departmentRef('procedure_offers_department_fk', t),
    uniqueIndex('procedure_offers_one_open').on(t.consultationId, t.openFlag),
    check('procedure_offers_price_non_negative', sql`${t.price} >= 0 and ${t.platformFee} >= 0`),
    index('procedure_offers_customer_idx').on(t.customerId, t.status),
    index('procedure_offers_business_idx').on(t.businessId, t.status),
  ],
);

/**
 * The customer asks to cancel or move a confirmed booking; the company approves or rejects.
 * A reschedule request already holds a place on the new time (released if it is not approved).
 * One pending request per booking.
 */
export const changeRequests = mysqlTable(
  'change_requests',
  {
    id: id(),
    appointmentId: int().notNull().references(() => appointments.id),
    businessId: int().notNull().references(() => businesses.id),
    customerId: int().notNull().references(() => users.id),
    type: changeRequestTypeEnum().notNull(),
    newSlotId: int().references(() => appointmentSlots.id),
    reason: text(),
    status: changeRequestStatusEnum().notNull().default('pending'),
    decidedById: int().references(() => users.id),
    decidedAt: ts(),
    decisionNote: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    pendingFlag: activeFlag(`status = 'pending'`),
  },
  (t) => [
    uniqueIndex('change_requests_one_pending').on(t.appointmentId, t.pendingFlag),
    index('change_requests_business_idx').on(t.businessId, t.status),
  ],
);

/** Append-only history of what happened to an appointment and who did it. */
export const appointmentEvents = mysqlTable(
  'appointment_events',
  {
    id: id(),
    appointmentId: int().notNull().references(() => appointments.id, { onDelete: 'cascade' }),
    type: varchar({ length: 40 }).notNull(),
    actorUserId: int().references(() => users.id),
    data: json(),
    createdAt: createdAt(),
  },
  (t) => [index('appointment_events_appointment_idx').on(t.appointmentId)],
);

/**
 * Online payments through the gateway (Whish Pay): one row per attempt (a Whish payment link
 * allows one try and then expires, so paying again makes a new row). external_id is the id Whish
 * knows the payment by: numeric and unique across databases (time-based), never reused.
 * The booking is paid only when Whish's status API answers success (never on a callback or a
 * redirect alone). note: 'late' = paid after the hold ended, 'duplicate' = the booking was already
 * paid; either way the money is refunded (the booking shows refund_due, or the admin sees it here).
 */
export const payments = mysqlTable(
  'payments',
  {
    id: id(),
    appointmentId: int().notNull().references(() => appointments.id),
    customerId: int().notNull().references(() => users.id),
    provider: varchar({ length: 20 }).notNull(),
    externalId: bigint({ mode: 'number' }).notNull(),
    amount: decimal({ precision: 12, scale: 2 }).notNull(),
    currency: currencyEnum().notNull(),
    collectUrl: text(),
    status: paymentAttemptStatusEnum().notNull().default('pending'),
    gatewayStatus: varchar({ length: 40 }),
    payerPhone: varchar({ length: 40 }),
    note: varchar({ length: 20 }),
    lastError: varchar({ length: 255 }),
    checkedAt: ts(),
    resolvedAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payments_external_id').on(t.externalId),
    index('payments_status_idx').on(t.status, t.createdAt),
    index('payments_appointment_idx').on(t.appointmentId),
  ],
);

// ─── Notes & reviews ────────────────────────────────────────────────────────

/**
 * kind = customer → written by the customer (visible to customer + company)
 *        internal → company only (never sent to customer pages)
 *        shared   → written by the company, visible to the customer
 */
export const notes = mysqlTable(
  'notes',
  {
    id: id(),
    businessId: int().notNull().references(() => businesses.id),
    branchId: int().notNull().references(() => branches.id),
    appointmentId: int().notNull().references(() => appointments.id),
    authorId: int().notNull().references(() => users.id),
    kind: noteKindEnum().notNull(),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('notes_appointment_idx').on(t.appointmentId)],
);

export const reviews = mysqlTable(
  'reviews',
  {
    id: id(),
    appointmentId: int().notNull().unique().references(() => appointments.id),
    businessId: int().notNull().references(() => businesses.id),
    branchId: int().notNull().references(() => branches.id),
    departmentId: int().notNull().references(() => departments.id),
    customerId: int().notNull().references(() => users.id),
    rating: smallint().notNull(),
    comment: text(),
    ownerReply: text(),
    repliedById: int().references(() => users.id),
    repliedAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [check('reviews_rating_range', sql`${t.rating} between 1 and 5`), index('reviews_branch_idx').on(t.branchId)],
);
