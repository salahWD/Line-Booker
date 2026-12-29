// Public pages:
//   /                 the search engine: find a company (words, category, sort) + a map of all of them
//   /business         for companies: what the service does, the commission, sign up
//   /<company>        the company's profile (Instagram-like): services to book, photos, reviews,
//                     hours and location
import * as branchModel from '../models/branch.model.js';
import * as businessModel from '../models/business.model.js';
import * as departmentModel from '../models/department.model.js';
import * as reviewService from '../services/review.service.js';
import * as settings from '../services/settings.service.js';
import * as availability from '../services/availability.service.js';
import { mediaUrl } from '../middleware/media.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import { COMPANY_CATEGORIES, RESERVED_SLUGS, SERVICE_CURRENCY } from '../config/constants.js';
import { env } from '../config/env.js';
import { notFound } from '../utils/errors.js';
import { formatMoney, moneyInText } from '../utils/money.js';
import { nowIn, hhmm, hoursText, todayIn, addDays, dayChip, time12 } from '../utils/dates.js';
import { companyPath } from '../utils/links.js';
import { t } from '../locales/index.js';

const PAGE_SIZE = 12;

/** Today's opening hours as text ("09:00–17:00" or "closed today") and whether it is open now. */
function todayHoursText(rows, timezone) {
  const now = nowIn(timezone);
  const today = (rows ?? []).filter((h) => h.weekday === now.weekday);
  if (!rows?.length) return { text: t('company.noHours'), open: null };
  if (!today.length) return { text: t('company.closedToday'), open: false };
  const time = now.toFormat('HH:mm:ss');
  const open = today.some((h) => h.openTime <= time && time < h.closeTime);
  return { text: hoursText(today, t('company.allDay')), open };
}

/** Category keys whose name or keywords match the search words ("مستشفى" → hospital). */
function categoriesMatching(q) {
  if (!q) return [];
  return COMPANY_CATEGORIES.filter((key) => {
    const words = `${t(`categories.${key}`)} ${t(`categoryKeywords.${key}`)}`.split(/\s+/).filter(Boolean);
    return words.some((word) => word.startsWith(q) || q.includes(word));
  });
}

/** Query string for links that keep the current search (sort tabs, "show more"). */
function searchHref(query, changes) {
  const params = new URLSearchParams();
  const merged = { ...query, ...changes };
  for (const key of ['q', 'category', 'city', 'sort', 'lat', 'lng', 'page', 'fav']) {
    const value = merged[key];
    if (value === undefined || value === null || value === '' || (key === 'sort' && value === 'popular') || (key === 'page' && value === 1)) continue;
    if (key === 'fav') { if (value.length) params.set(key, value.join(',')); continue; }
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `/?${text}` : '/';
}

/** The booking fee for a sentence ("prices include the $1 fee"), or null when there is none. */
const feeNote = (fee) => (Number(fee) > 0 ? moneyInText(fee, SERVICE_CURRENCY) : null);

/** "Tomorrow · 10:30 AM": a company's first free time, for its result card. */
function nextFreeLabel(slot, timezone) {
  if (!slot) return null;
  const today = todayIn(timezone);
  const day = slot.localDate === today ? t('common.today') : slot.localDate === addDays(today, 1) ? t('common.tomorrow') : dayChip(slot.localDate, timezone).weekday;
  return { day, time: time12(slot.localTime) };
}

/** The home page: search + ranked results + the map of every company found. */
export async function home(req, res) {
  const query = parse(v.search, req.query);
  const near = query.sort === 'near' && query.lat != null && query.lng != null ? { lat: query.lat, lng: query.lng } : null;
  const [found, categoryCounts, cities] = await Promise.all([
    businessModel.searchPublic({
      q: query.q,
      categories: categoriesMatching(query.q),
      category: query.category,
      city: query.city,
      ids: query.fav.length ? query.fav : null,
      sort: query.sort,
      near,
    }),
    businessModel.liveCategoryCounts(),
    businessModel.liveCities(),
  ]);
  const shown = found.slice(0, query.page * PAGE_SIZE);
  const [hours, nextFree] = await Promise.all([
    branchModel.hoursByBranch(shown.map((r) => r.branch_id)),
    businessModel.nextFreeSlots(shown.map((r) => r.id)),
  ]);
  const results = shown.map((r) => ({
    id: r.id,
    name: r.name,
    href: `/${r.slug}`,
    slug: r.slug,
    logo: mediaUrl(r.logo_path),
    cover: mediaUrl(r.cover_path),
    departments: String(r.department_names ?? '').split('\n').filter(Boolean).slice(0, 3),
    nextFree: nextFreeLabel(nextFree[r.id], r.timezone),
    categoryKey: r.category || null,
    category: r.category ? t(`categories.${r.category}`) : null,
    city: r.city || null,
    rating: r.rating_count ? { avg: r.rating_avg, count: r.rating_count } : null,
    bookings: r.bookings_count,
    open: todayHoursText(hours[r.branch_id], r.timezone).open,
    fromPrice: r.min_price == null ? null : formatMoney(r.min_price, SERVICE_CURRENCY),
    distance: r.distance_km == null ? null : r.distance_km,
    hasPin: r.latitude != null,
  }));
  // Every company found goes on the map (not only the ones listed so far).
  const pins = found
    .filter((r) => r.latitude != null && r.longitude != null)
    .map((r) => ({
      id: r.id,
      name: r.name,
      href: `/${r.slug}`,
      lat: r.latitude,
      lng: r.longitude,
      meta: [r.category ? t(`categories.${r.category}`) : null, r.city || null].filter(Boolean).join(' · '),
      rating: r.rating_count ? r.rating_avg : null,
    }));

  res.render('pages/public/home', {
    layout: 'layouts/landing',
    title: t('home.title'),
    query,
    results,
    total: found.length,
    pins,
    nearRequested: query.sort === 'near',
    favourites: query.fav.length > 0,
    cityPicker: {
      label: query.city || t('home.country'),
      options: [
        { href: searchHref(query, { city: '', page: 1 }), label: t('home.allCities'), current: !query.city },
        ...cities.map((c) => ({ href: searchHref(query, { city: c.city, page: 1 }), label: c.city, count: c.count, current: c.city === query.city })),
      ],
    },
    nearMissing: query.sort === 'near' && !near,
    categories: COMPANY_CATEGORIES.filter((key) => categoryCounts[key]).map((key) => ({ key, label: t(`categories.${key}`), count: categoryCounts[key] })),
    clearHref: '/',
    moreHref: found.length > shown.length ? searchHref(query, { page: query.page + 1 }) : null,
    sortHref: (sort) => searchHref(query, { sort, page: 1 }),
    categoryHref: (category) => searchHref(query, { category, page: 1 }),
    map: { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION, googleKey: env.GOOGLE_MAPS_API_KEY },
  });
}

/** For companies: the service explained, the commission, sign-up. */
export async function business(req, res) {
  const fee = await settings.platformFee();
  res.render('pages/public/business', {
    layout: 'layouts/landing',
    title: t('landing.title'),
    platformFee: feeNote(fee),
    platformFeeValue: Number(fee) || 0,
    siteHost: new URL(env.APP_URL).host,
  });
}

/** The first bookable day of a department as a short label (today / tomorrow / weekday + date), or null. */
async function nextBookable(department, branch) {
  const [first] = await availability.bookableDates(department, branch);
  if (!first) return null;
  const today = todayIn(branch.timezone);
  const label = first.date === today ? t('common.today') : first.date === addDays(today, 1) ? t('common.tomorrow') : `${first.weekday} ${first.day}`;
  return { date: first.date, label };
}

const looksLikeCompany = (slug) => /^[a-z0-9-]{3,50}$/.test(slug) && !RESERVED_SLUGS.has(slug);

/** site.com/<company>: the company's profile. */
export async function company(req, res, next) {
  const slug = String(req.params.companySlug).toLowerCase();
  if (!looksLikeCompany(slug)) return next();
  const found = await branchModel.findLiveSite(slug);
  if (!found) return next();
  const { business: biz, branch } = found;

  const departments = await departmentModel.listByBusiness(biz.id, { activeOnly: true });
  const [nextDates, hours, reviews, photos] = await Promise.all([
    Promise.all(departments.map((d) => nextBookable(d, branch))),
    branchModel.listHours(branch.id),
    reviewService.listForBranch(branch.id, 12),
    businessModel.listPhotos(biz.id),
  ]);
  // Patients book a consultation in a department (client feedback round 2): each row is one
  // department with its consultation fee and soonest free day. Services stay private.
  const bookable = departments.map((d, i) => ({
    id: d.id,
    name: d.name,
    description: d.description,
    price: Number(d.consultationPrice) > 0 ? formatMoney(d.consultationPrice, SERVICE_CURRENCY) : null,
    nextDate: nextDates[i]?.label ?? null,
  }));
  const soonest = nextDates.filter(Boolean).sort((a, b) => a.date.localeCompare(b.date))[0];

  res.render('pages/public/profile', {
    title: biz.name,
    business: biz,
    branch,
    logo: mediaUrl(biz.logoPath),
    cover: mediaUrl(biz.coverPath),
    category: biz.category ? t(`categories.${biz.category}`) : null,
    departments: bookable,
    photos: photos.map((p) => ({ id: p.id, url: mediaUrl(p.path) })),
    stats: {
      bookings: biz.bookingsCount,
      rating: biz.ratingCount ? Number(biz.ratingAvg) : null,
      reviews: biz.ratingCount,
      nextFree: soonest?.label ?? null,
    },
    reviews,
    hours,
    today: todayHoursText(hours, branch.timezone),
    pin: branch.latitude != null && branch.longitude != null ? { lat: Number(branch.latitude), lng: Number(branch.longitude) } : null,
    map: { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION, googleKey: env.GOOGLE_MAPS_API_KEY },
    tab: ['services', 'photos', 'reviews', 'info'].includes(req.query.tab) ? req.query.tab : null,
  });
}

/** site.com/<company>/<anything>: companies have no branches any more → the company page. */
export async function companyBranch(req, res, next) {
  const slug = String(req.params.companySlug).toLowerCase();
  if (!looksLikeCompany(slug)) return next();
  if (!(await businessModel.findLiveBySlug(slug))) return next();
  res.redirect(301, `/${slug}`);
}

async function loadBranch(slug) {
  const found = await branchModel.findPublicBySlug(String(slug));
  if (!found) throw notFound();
  return found;
}

/** Old links (/b/<place>, QR posters) keep working: they move to the company link. */
export async function branchPage(req, res) {
  const { business: biz } = await loadBranch(req.params.slug);
  res.redirect(301, companyPath(biz));
}
