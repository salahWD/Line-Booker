// Booking a date with a company:
//   departments → services (what is sold, with a price) and appointment_slots (free times)
//   appointments (+ their events and the customer's payment submissions)
// plus notes and reviews that attach to appointments.
//
// MySQL has no partial unique indexes, so "only one ACTIVE row" rules use a generated
// column that is 1 while the row is active and NULL otherwise (unique indexes ignore NULLs).
import { sql } from 'drizzle-orm';
import {
  mysqlTable, int, text, varchar, boolean, decimal, date, time, smallint, tinyint,
  index, uniqueIndex, unique, check, foreignKey,
} from 'drizzle-orm/mysql-core';
import { id, ts, createdAt, updatedAt, json } from './columns.js';
import { users, businesses, branches } from './core.js';
import {
  appointmentStatusEnum, paymentStatusEnum, submissionStatusEnum, currencyEnum, feeTypeEnum, noteKindEnum,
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
    sortOrder: smallint().notNull().default(0),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: 'departments_branch_fk', columns: [t.branchId, t.businessId], foreignColumns: [branches.id, branches.businessId] }),
    unique('departments_id_branch_business_uq').on(t.id, t.branchId, t.businessId),
    index('departments_branch_idx').on(t.branchId),
  ],
);

// ─── Services ────────────────────────────────────────────────────────────────

/**
 * What a company sells, with its price (USD). Each service belongs to one department: booking a
 * service means picking a free time of that department. The customer pays price + the platform fee.
 */
export const services = mysqlTable(
  'services',
  {
    id: id(),
    businessId: int().notNull(),
    branchId: int().notNull(),
    departmentId: int().notNull(),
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
    paymentConfirmedById: int().references(() => users.id),
    paymentConfirmedAt: ts(),
    customerNote: text(),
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
    activeFlag: activeFlag(`status in ('held', 'confirmed')`),
  },
  (t) => [
    departmentRef('appointments_department_fk', t),
    // One active appointment per customer, per department, per day.
    uniqueIndex('appointments_one_active_per_day').on(t.customerId, t.departmentId, t.localDate, t.activeFlag),
    index('appointments_branch_day_idx').on(t.branchId, t.localDate),
    index('appointments_status_hold_idx').on(t.status, t.holdExpiresAt),
    index('appointments_customer_idx').on(t.customerId),
    index('appointments_business_status_idx').on(t.businessId, t.status),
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

/** "I transferred the money" submissions, reviewed manually by the platform admin. */
export const paymentSubmissions = mysqlTable(
  'payment_submissions',
  {
    id: id(),
    appointmentId: int().notNull().references(() => appointments.id),
    customerId: int().notNull().references(() => users.id),
    transactionRef: varchar({ length: 80 }).notNull(),
    proofPath: varchar({ length: 255 }),
    proofMime: varchar({ length: 60 }),
    proofSize: int(),
    status: submissionStatusEnum().notNull().default('pending'),
    reviewedById: int().references(() => users.id),
    reviewedAt: ts(),
    reviewNote: text(),
    createdAt: createdAt(),
    pendingFlag: activeFlag(`status = 'pending'`),
  },
  (t) => [
    uniqueIndex('payment_submissions_one_pending').on(t.appointmentId, t.pendingFlag),
    index('payment_submissions_status_idx').on(t.status, t.createdAt),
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
