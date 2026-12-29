// Time helpers. Rule of thumb used everywhere:
//   - instants (timestamps) are stored in UTC (timestamptz)
//   - calendar days and wall-clock times are stored in the BRANCH's timezone ('YYYY-MM-DD', 'HH:mm')
import { DateTime, Settings } from 'luxon';
import { currentLang, t } from '../locales/index.js';

// Machine formats (toFormat('HH:mm'), ISO dates sent to SQL) must always use Western digits,
// so Luxon's defaults stay neutral; Arabic is applied only to human-readable dates below.
Settings.defaultLocale = 'en-GB';
Settings.defaultNumberingSystem = 'latn';

// Human-readable dates follow the request's language: Levantine Arabic month names
// ("تشرين الثاني") or English ("23 November"), always with Western digits.
const AR = { locale: 'ar-LB', numberingSystem: 'latn' };
const EN = { locale: 'en-GB', numberingSystem: 'latn' };
const human = () => (currentLang() === 'en' ? EN : AR);

/** Current moment in the given timezone (Luxon DateTime). */
export const nowIn = (tz) => DateTime.now().setZone(tz);

/** Today's calendar date in the given timezone, e.g. '2026-11-23'. */
export const todayIn = (tz) => nowIn(tz).toISODate();

/** Branch-local date + time → JS Date (UTC instant). */
export function localToDate(isoDate, hhmm, tz) {
  return DateTime.fromISO(`${isoDate}T${hhmm.slice(0, 5)}`, { zone: tz }).toJSDate();
}

/** JS Date → DateTime in the given zone. */
export const inZone = (date, tz) => DateTime.fromJSDate(new Date(date)).setZone(tz);

/** "10:45" */
export const formatTime = (date, tz) => (date ? inZone(date, tz).toFormat('HH:mm') : '');

/** "الاثنين 23 تشرين الثاني 2026" — for a 'YYYY-MM-DD' string or a Date. */
export function formatDate(value, tz) {
  if (!value) return '';
  const dt = typeof value === 'string' ? DateTime.fromISO(value, { zone: tz }) : inZone(value, tz);
  return dt.reconfigure(human()).toFormat('cccc d LLLL yyyy');
}

/** Short day label for date chips: { weekday: 'الاثنين', day: '23 تشرين الثاني' } */
export function dayChip(isoDate, tz) {
  const dt = DateTime.fromISO(isoDate, { zone: tz }).reconfigure(human());
  return { weekday: dt.toFormat('cccc'), day: dt.toFormat('d LLLL') };
}

/** A wall-clock time on a 12-hour dial, as people say it: "10:30 ص" / "10:30 AM". */
export function time12(value) {
  const [h, m] = hhmm(value).split(':').map(Number);
  if (Number.isNaN(h)) return '';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? t('time.am') : t('time.pm')}`;
}

/** "23/11/2026 10:45" */
export function formatDateTime(date, tz) {
  return date ? inZone(date, tz).toFormat('dd/MM/yyyy HH:mm') : '';
}

/** 'HH:mm:ss' (Postgres time) → 'HH:mm' */
export const hhmm = (t) => (t ? String(t).slice(0, 5) : '');

/** One day's opening hours as text ("09:00–13:00، 15:00–19:00"); a whole day reads as `allDayText`. */
export function hoursText(rows, allDayText) {
  if (rows.some((h) => hhmm(h.openTime) === '00:00' && hhmm(h.closeTime) >= '23:59')) return allDayText;
  return rows.map((h) => `${hhmm(h.openTime)}–${hhmm(h.closeTime)}`).join(currentLang() === 'en' ? ', ' : '، ');
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a 'YYYY-MM-DD' date. */
export const weekdayOf = (isoDate) => DateTime.fromISO(isoDate).weekday;

/** Inclusive list of 'YYYY-MM-DD' strings between two dates. */
export function dateRange(fromIso, toIso) {
  const out = [];
  let d = DateTime.fromISO(fromIso);
  const end = DateTime.fromISO(toIso);
  while (d <= end) {
    out.push(d.toISODate());
    d = d.plus({ days: 1 });
  }
  return out;
}

export const addDays = (isoDate, days) => DateTime.fromISO(isoDate).plus({ days }).toISODate();

export const minutesBetween = (a, b) => (new Date(b) - new Date(a)) / 60000;
