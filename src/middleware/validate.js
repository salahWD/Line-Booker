// Zod validation helpers. Messages follow the request's language: Zod's built-in "ar" / "en"
// messages, and our own messages written as locale keys ('validation.invalidDate') in the schemas.
import { z } from 'zod';
import { ar, en } from 'zod/locales';
import { validationError } from '../utils/errors.js';
import { t, currentLang } from '../locales/index.js';

z.config(ar());
const zodMessages = { ar: ar().localeError, en: en().localeError };
const LOCALE_KEY = /^[a-z][A-Za-z]*(\.[A-Za-z0-9_]+)+$/;

/** { fieldName: firstMessage } from a ZodError. */
export function fieldErrors(error) {
  const out = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_';
    if (!out[key]) out[key] = LOCALE_KEY.test(issue.message) ? t(issue.message) : issue.message;
  }
  return out;
}

/** Parses `data` or throws a 422 AppError that carries the field errors. */
export function parse(schema, data) {
  const result = schema.safeParse(data ?? {}, { error: zodMessages[currentLang()] });
  if (result.success) return result.data;
  throw validationError(fieldErrors(result.error));
}

/** Middleware version: replaces req.body (or req.query) with the parsed value. */
export const validate = (schema, source = 'body') => (req, res, next) => {
  const parsed = parse(schema, req[source]);
  if (source === 'query') req.validQuery = parsed;
  else req[source] = parsed;
  next();
};
