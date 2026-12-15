// Staff input: owner (appointments, profile, settings, departments, services) and platform admin.
import { z } from 'zod';
import {
  requiredText, optionalText, checkbox, int, optionalInt, isoDate, hhmmTime,
  optionalPhone, arrayOf, companySlug, money, optionalChoice, optionalUrl, optionalCoordinate,
} from './common.js';
import { CURRENCIES, COMPANY_CATEGORIES, SERVICE_KINDS } from '../config/constants.js';

// ── Owner: appointments ────────────────────────────────────────
export const staffNote = z.object({ body: requiredText(1000), kind: z.enum(['internal', 'shared']) });
export const cancelReason = z.object({ reason: optionalText(300) });

// ── Owner: company profile (public page site.com/<company>) ─────
export const profile = z
  .object({
    name: requiredText(120),
    slug: companySlug,
    category: optionalChoice(COMPANY_CATEGORIES),
    description: optionalText(1000),
    phone: optionalPhone,
    website: optionalUrl,
    instagram: z
      .string()
      .trim()
      .max(80)
      .optional()
      .transform((v) => (v ? v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/\/.*$/, '') : null))
      .refine((v) => !v || /^[A-Za-z0-9._]{1,30}$/.test(v), 'validation.instagram'),
    facebook: optionalUrl,
    city: optionalText(80).transform((v) => v ?? ''),
    address: optionalText(300),
    latitude: optionalCoordinate(90),
    longitude: optionalCoordinate(180),
  })
  .refine((v) => (v.latitude == null) === (v.longitude == null), { path: ['latitude'], message: 'validation.pinBoth' });

// ── Owner: booking rules of the company's place ────────────────
export const siteSettings = z.object({
  timezone: z.string().trim().min(3).max(64).default('Asia/Beirut'),
  holdMinutes: optionalInt(5, 1440),
  minNoticeMinutes: int(0, 10_080),
  bookingWindowDays: int(1, 60),
  allowReschedule: checkbox,
  cancellationPolicyText: optionalText(1000),
});

export const hours = z
  .object({
    weekday: arrayOf(z.coerce.number().int().min(1).max(7)),
    openTime: arrayOf(hhmmTime),
    closeTime: arrayOf(hhmmTime),
  })
  .transform((v, ctx) => {
    const rows = v.weekday.map((weekday, i) => ({ weekday, openTime: v.openTime[i], closeTime: v.closeTime[i] }));
    rows.forEach((r, i) => {
      if (!r.openTime || !r.closeTime || r.closeTime <= r.openTime) {
        ctx.addIssue({ code: 'custom', path: ['closeTime', i], message: 'validation.closeAfterOpen' });
      }
    });
    return rows;
  });

export const holiday = z.object({ date: isoDate, reason: optionalText(120) });

// ── Owner: department ──────────────────────────────────────────
export const department = z.object({
  name: requiredText(120),
  description: optionalText(300),
  sortOrder: int(0, 100).catch(0),
  isActive: checkbox,
});

// ── Owner: services (price in USD; customers pay it + the platform fee) ──
export const service = z.object({
  kind: z.enum(SERVICE_KINDS).catch('consultation'),
  name: requiredText(120),
  description: optionalText(500),
  price: z.coerce.number().min(0, 'validation.priceNegative').max(100_000).transform((v) => v.toFixed(2)),
  durationMinutes: optionalInt(5, 600),
  departmentId: int(1, 2_147_483_647),
  sortOrder: int(0, 1000).catch(0),
  isActive: checkbox,
});

// ── Owner: slots ───────────────────────────────────────────────
export const slotGenerator = z
  .object({
    fromDate: isoDate,
    toDate: isoDate,
    weekdays: arrayOf(z.coerce.number().int().min(1).max(7)).refine((v) => v.length > 0, 'validation.pickWeekday'),
    startTime: hhmmTime,
    endTime: hhmmTime,
    slotMinutes: int(5, 480),
    capacity: int(1, 50),
  })
  .refine((v) => v.endTime > v.startTime, { path: ['endTime'], message: 'validation.endAfterStart' });

export const singleSlot = z.object({ date: isoDate, time: hhmmTime, durationMinutes: int(5, 480), capacity: int(1, 50) });

export const reply = z.object({ reply: requiredText(1000) });

export const reportQuery = z.object({
  from: isoDate.optional().or(z.literal('')).transform((v) => v || undefined),
  to: isoDate.optional().or(z.literal('')).transform((v) => v || undefined),
  departmentId: optionalInt(1, 2_147_483_647).optional(),
});

// ── Platform admin ─────────────────────────────────────────────
export const business = z.object({
  name: requiredText(120),
  slug: companySlug,
  category: optionalChoice(COMPANY_CATEGORIES),
  phone: optionalPhone,
  ownerName: requiredText(80),
  ownerEmail: z.string().trim().toLowerCase().email('validation.invalidEmail'),
  ownerPhone: optionalPhone,
  ownerPassword: z.string().min(8, 'validation.password8').max(200),
  // Optional: start the business on a plan right away (no payment request).
  planId: optionalInt(1, 2_147_483_647),
});

// ── Platform admin: plans ──────────────────────────────────────
export const plan = z.object({
  name: requiredText(80),
  description: optionalText(500),
  price: money,
  currency: z.enum(CURRENCIES),
  durationDays: optionalInt(1, 3650),
  sortOrder: int(0, 1000),
  isActive: checkbox,
});

export const planReject = z.object({ reason: requiredText(300) });

export const planPayment = z.object({ transactionRef: optionalText(80) });

export const platformSettings = z.object({
  whishPaymentUrl: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => v || null)
    .refine((v) => !v || /^https:\/\/\S+$/.test(v), 'validation.httpsOnly'),
  paymentInstructions: optionalText(1000),
  defaultHoldMinutes: int(5, 1440),
  platformFee: z.coerce.number().min(0).max(1000).transform((v) => v.toFixed(2)),
});

export const rejectPayment = z.object({ reason: requiredText(300) });

// ── Owner: the procedure set for a patient after their visit ───
// A procedure from the list (serviceId) fills in what is left empty; otherwise name + price.
const optionalMoney = z.preprocess(
  (v) => (v === '' || v === undefined || v === null ? null : v),
  z.coerce.number().min(0, 'validation.priceNegative').max(100_000).transform((v) => v.toFixed(2)).nullable(),
);
export const offer = z.object({
  serviceId: optionalInt(1, 2_147_483_647),
  name: optionalText(120),
  price: optionalMoney,
  departmentId: optionalInt(1, 2_147_483_647),
  durationMinutes: optionalInt(5, 600),
  details: optionalText(1000),
});

// ── Owner: deciding a customer's cancel / move request ─────────
export const requestReject = z.object({ note: optionalText(300) });

// ── Platform admin: a refund sent back through Whish ───────────
export const refund = z.object({ refundRef: z.string().trim().min(3, 'validation.transactionRef').max(80) });
