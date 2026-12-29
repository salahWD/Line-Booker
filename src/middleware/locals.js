// Values every view can use: the current user, translations, CSRF token, flash messages,
// old form input after a validation error, and formatting helpers.
import { env } from '../config/env.js';
import { translate, messagesFor, dirOf } from '../locales/index.js';
import { ensureCsrfToken } from './csrf.js';
import { formatMoney, moneyInText } from '../utils/money.js';
import { formatDate, formatTime, formatDateTime, hhmm, hoursText, time12 } from '../utils/dates.js';
import { maskPhone } from '../utils/phone.js';
import * as links from '../utils/links.js';
import { icon, stars, categoryIcon } from '../utils/icons.js';
import { unreadCount } from '../services/inbox.service.js';
import { logger } from '../utils/logger.js';

/** Escapes JSON for safe embedding inside <script type="application/json">. */
const safeJson = (value) => JSON.stringify(value ?? null).replace(/</g, '\\u003c');

export function locals(req, res, next) {
  const session = req.session;
  const lang = req.lang;
  const t = (key, vars) => translate(lang, key, vars);
  res.locals.t = t;
  res.locals.lang = lang;
  res.locals.dir = dirOf(lang);
  res.locals.otherLang = lang === 'ar' ? 'en' : 'ar';
  res.locals.appName = env.APP_NAME;
  res.locals.currentUser = req.user ?? null;
  res.locals.currentPath = req.path;
  res.locals.currentUrl = req.method === 'GET' ? req.originalUrl : req.path;
  res.locals.csrfToken = ensureCsrfToken(req);
  res.locals.isDev = !env.isProduction;
  res.locals.mockNotifications = !env.isProduction && env.SMS_PROVIDER === 'mock'; // real SMS: no test inbox
  res.locals.clientStrings = safeJson({ ...messagesFor('ar').client, ...messagesFor(lang).client });
  res.locals.safeJson = safeJson;
  res.locals.timezone = env.DEFAULT_TIMEZONE;

  // One-time values set before a redirect (Post/Redirect/Get). They are used up only when a page
  // is rendered, so a redirect in between (or a background JSON poll) doesn't swallow them.
  res.locals.flash = session.flash ?? [];
  res.locals.old = session.old ?? {};
  res.locals.errors = session.formErrors ?? {};
  const render = res.render.bind(res);
  res.locals.unreadCount = null;
  res.render = (...args) => {
    delete session.flash;
    delete session.old;
    delete session.formErrors;
    // Patients: the tab bar's "Notifications" count, looked up only when a page is drawn.
    if (req.user?.role !== 'customer' || res.locals.unreadCount !== null || args[1]?.layout === false) return render(...args);
    unreadCount(req.user)
      .then((n) => { res.locals.unreadCount = n; })
      .catch((err) => logger.warn('unread count failed', err.message))
      .finally(() => render(...args));
  };

  res.locals.links = links;
  res.locals.icon = icon;
  res.locals.stars = stars;
  res.locals.categoryIcon = categoryIcon;
  res.locals.fmt = { money: formatMoney, moneyInText, hours: (rows) => hoursText(rows, t('company.allDay')), date: formatDate, time: formatTime, dateTime: formatDateTime, hhmm, time12, maskPhone };
  next();
}

/** req.flash('success' | 'error' | 'info', message) — shown once on the next page. */
export function flashHelper(req, res, next) {
  req.flash = (type, message) => {
    req.session.flash = [...(req.session.flash ?? []), { type, message }];
  };
  next();
}
