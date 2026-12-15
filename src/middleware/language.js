// Picks the interface language for each request and runs the rest of the request in it.
//   1. the `lang` cookie (set by the العربية / English switch, GET /lang/:lang)
//   2. the signed-in user's saved language
//   3. Arabic
// A signed-in user's choice is also saved on their account, so their SMS and push messages
// (sent later, by jobs or by other people's actions) use it too.
import * as userModel from '../models/user.model.js';
import { LANGUAGES } from '../config/constants.js';
import { normalizeLang, runWithLang, DEFAULT_LANG } from '../locales/index.js';
import { safeNext } from '../utils/http.js';
import { logger } from '../utils/logger.js';

const COOKIE = 'lang';
const YEAR_MS = 365 * 86_400_000;

function cookieLang(req) {
  const match = /(?:^|;\s*)lang=([a-z]{2})(?:;|$)/.exec(req.headers.cookie ?? '');
  return match && LANGUAGES.includes(match[1]) ? match[1] : null;
}

/** Saves the language on the account when it differs (fire and forget: never blocks the page). */
function remember(user, lang) {
  if (!user || (user.language ?? DEFAULT_LANG) === lang) return;
  user.language = lang;
  userModel.update(user.id, { language: lang }).catch((err) => logger.error('Saving the language failed', err));
}

export function language(req, res, next) {
  const fromCookie = cookieLang(req);
  const lang = normalizeLang(fromCookie ?? req.user?.language ?? DEFAULT_LANG);
  if (fromCookie) remember(req.user, lang);
  req.lang = lang;
  runWithLang(lang, next);
}

/** GET /lang/:lang?next=/page — the language switch in the header. */
export function switchLanguage(req, res) {
  const lang = normalizeLang(req.params.lang);
  res.cookie(COOKIE, lang, { maxAge: YEAR_MS, httpOnly: true, sameSite: 'lax', secure: req.secure });
  remember(req.user, lang);
  res.redirect(safeNext(req.query.next, '/'));
}

/**
 * Express hands control back to us from stream callbacks (multipart uploads) where the request's
 * language context is lost. Wrap such middleware so `next` runs in the request's language again.
 */
export const keepLanguage = (middleware) => (req, res, next) =>
  middleware(req, res, (err) => runWithLang(req.lang, () => next(err)));
