// Building blocks for form validation (HTML forms send everything as strings).
import { z } from 'zod';
import { normalizePhone } from '../utils/phone.js';
import { t } from '../locales/index.js';
import { RESERVED_SLUGS } from '../config/constants.js';

/** Trimmed text; empty → null. */
export const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

export const requiredText = (max = 200) => z.string().trim().min(1, 'common.required').max(max);

/** HTML checkbox: present ("on") = true, missing = false. */
export const checkbox = z.preprocess((v) => v === 'on' || v === 'true' || v === '1' || v === true, z.boolean());

export const int = (min, max) => z.coerce.number().int().min(min).max(max);

export const optionalInt = (min, max) =>
  z.preprocess((v) => (v === '' || v === undefined || v === null ? null : v), z.coerce.number().int().min(min).max(max).nullable());

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.invalidDate');
export const hhmmTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'validation.invalidTime');

/** Phone in any common local format → E.164. */
export const phone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const normalized = normalizePhone(v);
    if (!normalized) ctx.addIssue({ code: 'custom', message: t('auth.invalidPhone') });
    return normalized ?? '';
  });

export const optionalPhone = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const normalized = normalizePhone(v);
    if (!normalized) ctx.addIssue({ code: 'custom', message: t('auth.invalidPhone') });
    return normalized;
  });

/** Single value or repeated form field → array. */
export const arrayOf = (schema) => z.preprocess((v) => (v === undefined || v === '' ? [] : Array.isArray(v) ? v : [v]), z.array(schema));

export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'validation.slugChars')
  .max(80);

/**
 * A company link: site.com/<companySlug>. At least 3 characters, and never a word the site
 * itself uses at the root (login, admin, …).
 */
export const companySlug = slug
  .min(3, 'validation.slugMin')
  .max(50)
  .refine((v) => !RESERVED_SLUGS.has(v), 'validation.slugReserved');

export const money = z.coerce.number().min(0).max(100_000_000).transform((v) => v.toFixed(2));

/** Optional choice from a fixed list; '' → null. */
export const optionalChoice = (values) => z.preprocess((v) => (v === '' || v === undefined ? null : v), z.enum(values).nullable());

/** Optional web address; a bare "example.com" gets https:// in front. Only http(s). */
export const optionalUrl = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const value = /^https?:\/\//i.test(v) ? v : `https://${v}`;
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) throw new Error('bad');
      return url.toString();
    } catch {
      ctx.addIssue({ code: 'custom', message: t('validation.invalidUrl') });
      return null;
    }
  });

/** Optional decimal coordinate within ±limit; '' → null. */
export const optionalCoordinate = (limit) =>
  z.preprocess((v) => (v === '' || v === undefined || v === null ? null : v), z.coerce.number().min(-limit).max(limit).nullable())
    .transform((v) => (v == null ? null : v.toFixed(6)));
