// Translations: Arabic (default, right-to-left) and English.
//
// `t(key, vars)` answers in the language of the request being handled: the language middleware
// (middleware/language.js) runs every request inside `runWithLang(lang, …)`, and Node's
// AsyncLocalStorage carries that through every await. Background jobs have no request: they get
// Arabic unless they pass the recipient's language explicitly (`translate(lang, …)`).
// Views get their own `t`, bound to the request's language (middleware/locals.js).
import { AsyncLocalStorage } from 'node:async_hooks';
import ar from './ar.js';
import en from './en.js';
import { LANGUAGES } from '../config/constants.js';

const catalogs = { ar, en };
const store = new AsyncLocalStorage();

export const DEFAULT_LANG = LANGUAGES[0];

/** A supported language code, or the default. */
export const normalizeLang = (value) => (LANGUAGES.includes(value) ? value : DEFAULT_LANG);

export const dirOf = (lang) => (lang === 'ar' ? 'rtl' : 'ltr');

/** The language of the request being handled (Arabic outside a request). */
export const currentLang = () => store.getStore()?.lang ?? DEFAULT_LANG;

/** Runs `fn` (and everything it awaits) in `lang`. */
export const runWithLang = (lang, fn) => store.run({ lang: normalizeLang(lang) }, fn);

/** The whole message tree of a language (for the browser strings). */
export const messagesFor = (lang) => catalogs[normalizeLang(lang)];

const lookup = (tree, key) => key.split('.').reduce((obj, part) => (obj == null ? obj : obj[part]), tree);

/**
 * "a.b.c" in `lang` with {placeholders} filled in. A key missing in English falls back to Arabic;
 * a key missing everywhere comes back as itself, so gaps are easy to spot.
 */
export function translate(lang, key, vars) {
  let value = lookup(catalogs[normalizeLang(lang)], key);
  if (value == null && lang !== DEFAULT_LANG) value = lookup(catalogs[DEFAULT_LANG], key);
  if (typeof value !== 'string') return value ?? key;
  if (!vars) return value;
  return value.replace(/\{(\w+)\}/g, (_, name) => (vars[name] ?? `{${name}}`));
}

/** Translation in the current request's language. */
export const t = (key, vars) => translate(currentLang(), key, vars);
