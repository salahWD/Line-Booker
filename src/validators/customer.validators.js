// Customer-side input: login, booking, payments, notes, reviews, line alerts.
import { z } from 'zod';
import { phone, optionalPhone, requiredText, optionalText, int, isoDate, companySlug } from './common.js';
import { ALERT_LEAD_CHOICES } from '../config/constants.js';

export const phoneLogin = z.object({ phone, next: z.string().optional() });

export const otpVerify = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'الرمز يتكون من 6 أرقام'),
  next: z.string().optional(),
});

export const welcome = z.object({ name: requiredText(80), next: z.string().optional() });

export const staffLogin = z.object({
  identifier: requiredText(160),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
});

export const hold = z.object({ slotId: int(1, 2_147_483_647), note: optionalText(500) });

export const reschedule = z.object({ slotId: int(1, 2_147_483_647) });

export const dateQuery = z.object({ date: isoDate.optional() });

export const transfer = z.object({
  transactionRef: z.string().trim().min(3, 'أدخل رقم العملية كما يظهر في Whish').max(80),
});

export const note = z.object({ body: requiredText(1000) });

export const review = z.object({ rating: int(1, 5), comment: optionalText(1000) });

export const alertLead = z.object({ minutes: z.coerce.number().int().refine((v) => ALERT_LEAD_CHOICES.includes(v)) });

export const pushToken = z.object({ token: z.string().min(10).max(4096) });

// Business owner sign-up (company + owner account). The plan is chosen afterwards.
export const registerBusiness = z.object({
  companyName: requiredText(120),
  slug: companySlug,
  ownerName: requiredText(80),
  email: z.string().trim().toLowerCase().email('بريد إلكتروني غير صالح').max(160),
  phone: optionalPhone,
  password: z.string().min(10, 'كلمة المرور 10 أحرف على الأقل').max(200),
  // Plan picked on the landing page (optional: "I'll choose later" sends an empty value).
  plan: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{1,9}$/).optional()),
});
