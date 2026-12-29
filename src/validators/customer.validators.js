// Customer-side input: login, search, booking, payments, notes, reviews.
import { z } from 'zod';
import { phone, optionalPhone, requiredText, optionalText, int, isoDate, companySlug, optionalChoice } from './common.js';
import { COMPANY_CATEGORIES } from '../config/constants.js';

export const phoneLogin = z.object({ phone, next: z.string().optional() });

export const otpVerify = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'validation.codeDigits'),
  next: z.string().optional(),
});

export const welcome = z.object({ name: requiredText(80), next: z.string().optional() });

export const staffLogin = z.object({
  identifier: requiredText(160),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
});

export const hold = z.object({ slotId: int(1, 2_147_483_647), note: optionalText(500), date: isoDate.optional().catch(undefined) });

export const reschedule = z.object({ slotId: int(1, 2_147_483_647) });

export const dateQuery = z.object({ date: isoDate.optional() });

/** Step 2 of booking: the day shown and (after a login) the time chosen before it. */
export const slotQuery = z.object({
  date: isoDate.optional().catch(undefined),
  slot: z.coerce.number().int().min(1).max(2_147_483_647).optional().catch(undefined),
});

export const note = z.object({ body: requiredText(1000) });

export const review = z.object({ rating: int(1, 5), comment: optionalText(1000) });

export const pushToken = z.object({ token: z.string().min(10).max(4096) });

// Business owner sign-up (company + owner account). The plan is chosen afterwards.
export const registerBusiness = z.object({
  companyName: requiredText(120),
  slug: companySlug,
  category: optionalChoice(COMPANY_CATEGORIES),
  ownerName: requiredText(80),
  email: z.string().trim().toLowerCase().email('validation.invalidEmail').max(160),
  phone: optionalPhone,
  password: z.string().min(10, 'validation.password10').max(200),
});

// Home page search: words, a category, the sort and (for "nearest") the visitor's position.
const SORTS = ['popular', 'rating', 'near'];
export const search = z.object({
  q: z.string().trim().max(80).optional().catch('').transform((v) => v ?? ''),
  category: optionalChoice(COMPANY_CATEGORIES).catch(null),
  sort: z.enum(SORTS).optional().catch(undefined).transform((v) => v ?? 'popular'),
  lat: z.coerce.number().min(-90).max(90).optional().catch(undefined),
  lng: z.coerce.number().min(-180).max(180).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(50).optional().catch(undefined).transform((v) => v ?? 1),
  city: z.string().trim().max(80).optional().catch('').transform((v) => v ?? ''),
  // The visitor's saved clinics (hearts kept in their browser): "3,8,12".
  fav: z
    .string()
    .max(400)
    .optional()
    .catch('')
    .transform((v) => [...new Set(String(v ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 50)),
});

// A confirmed booking: the customer asks the company (optional reason).
export const cancelRequest = z.object({ reason: optionalText(300) });

// A procedure the doctor set: book a time for it, or decline it.
export const offerBook = z.object({ slotId: int(1, 2_147_483_647), note: optionalText(500) });
export const offerDecline = z.object({ reason: optionalText(300) });
