// Public pages:
//   /                 the search engine: find a company (words, category, sort) + a map of all of them
//   /business         for companies: what the service does, the plans, sign up
//   /<company>        the company's profile (Instagram-like): take a number, book a service, photos,
//                     reviews, hours and location
import * as branchModel from '../models/branch.model.js';
import * as businessModel from '../models/business.model.js';
import * as lineModel from '../models/line.model.js';
import * as ticketModel from '../models/ticket.model.js';
import * as lineService from '../services/line.service.js';
import * as reviewService from '../services/review.service.js';
import * as planService from '../services/plan.service.js';
import * as catalog from '../services/catalog.service.js';
import * as settings from '../services/settings.service.js';
import * as availability from '../services/availability.service.js';
import * as realtime from '../services/realtime.service.js';
import { mediaUrl } from '../middleware/media.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import { COMPANY_CATEGORIES, RESERVED_SLUGS, SERVICE_CURRENCY } from '../config/constants.js';
import { env } from '../config/env.js';
import { notFound } from '../utils/errors.js';
import { formatMoney, moneyInText } from '../utils/money.js';
import { nowIn, hhmm, hoursText, todayIn, addDays } from '../utils/dates.js';
import { companyPath } from '../utils/links.js';
import { t } from '../locales/ar.js';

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
  for (const key of ['q', 'category', 'sort', 'lat', 'lng', 'page']) {
    const value = merged[key];
    if (value === undefined || value === null || value === '' || (key === 'sort' && value === 'popular') || (key === 'page' && value === 1)) continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `/?${text}` : '/';
}

/** The booking fee for a sentence ("prices include the $1 fee"), or null when there is none. */
const feeNote = (fee) => (Number(fee) > 0 ? moneyInText(fee, SERVICE_CURRENCY) : null);

/** The home page: search + ranked results + the map of every company found. */
export async function home(req, res) {
  const query = parse(v.search, req.query);
  const near = query.sort === 'near' && query.lat != null && query.lng != null ? { lat: query.lat, lng: query.lng } : null;
  const [found, categoryCounts, fee] = await Promise.all([
    businessModel.searchPublic({ q: query.q, categories: categoriesMatching(query.q), category: query.category, sort: query.sort, near }),
    businessModel.liveCategoryCounts(),
    settings.platformFee(),
  ]);
  const shown = found.slice(0, query.page * PAGE_SIZE);
  const hours = await branchModel.hoursByBranch(shown.map((r) => r.branch_id));
  const results = shown.map((r) => ({
    id: r.id,
    name: r.name,
    href: `/${r.slug}`,
    logo: mediaUrl(r.logo_path),
    category: r.category ? t(`categories.${r.category}`) : null,
    city: r.city || null,
    rating: r.rating_count ? { avg: r.rating_avg, count: r.rating_count } : null,
    bookings: r.bookings_count,
    waiting: r.waiting,
    open: todayHoursText(hours[r.branch_id], r.timezone).open,
    fromPrice: r.min_price == null ? null : formatMoney(settings.priceOf(r.min_price, fee).total, SERVICE_CURRENCY),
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
      waiting: r.waiting,
    }));

  res.render('pages/public/home', {
    layout: 'layouts/landing',
    title: t('home.title'),
    query,
    results,
    total: found.length,
    pins,
    nearRequested: query.sort === 'near',
    nearMissing: query.sort === 'near' && !near,
    categories: COMPANY_CATEGORIES.filter((key) => categoryCounts[key]).map((key) => ({ key, label: t(`categories.${key}`), count: categoryCounts[key] })),
    moreHref: found.length > shown.length ? searchHref(query, { page: query.page + 1 }) : null,
    sortHref: (sort) => searchHref(query, { sort, page: 1 }),
    categoryHref: (category) => searchHref(query, { category, page: 1 }),
    map: { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION },
  });
}

/** For companies: the service explained, the plans, sign-up. */
export async function business(req, res) {
  const plans = await planService.listPublic();
  // A free plan with a duration is the page's one hard fact ("start free for N days").
  const freePlan = plans.find((p) => Number(p.price) <= 0) ?? null;
  res.render('pages/public/business', {
    layout: 'layouts/landing',
    title: t('landing.title'),
    plans,
    freePlan,
    platformFee: feeNote(await settings.platformFee()),
    siteHost: new URL(env.APP_URL).host,
  });
}

/** The first bookable day of a line as a short label (today / tomorrow / weekday + date), or null. */
async function nextBookable(line, branch) {
  const [first] = await availability.bookableDates(line, branch);
  if (!first) return null;
  const today = todayIn(branch.timezone);
  if (first.date === today) return t('common.today');
  if (first.date === addDays(today, 1)) return t('common.tomorrow');
  return `${first.weekday} ${first.day}`;
}

const looksLikeCompany = (slug) => /^[a-z0-9-]{3,50}$/.test(slug) && !RESERVED_SLUGS.has(slug);

/** site.com/<company>: the company's profile. */
export async function company(req, res, next) {
  const slug = String(req.params.companySlug).toLowerCase();
  if (!looksLikeCompany(slug)) return next();
  const found = await branchModel.findLiveSite(slug);
  if (!found) return next();
  const { business: biz, branch } = found;

  const lines = await lineModel.listByBranch(branch.id, { activeOnly: true });
  const customerId = req.user?.role === 'customer' ? req.user.id : null;
  const [summaries, nextDates, hours, reviews, services, photos, mine] = await Promise.all([
    Promise.all(lines.map((line) => lineService.publicLineSummary(line, branch))),
    Promise.all(lines.map((line) => nextBookable(line, branch))),
    branchModel.listHours(branch.id),
    reviewService.listForBranch(branch.id, 12),
    catalog.listForCustomers(biz.id),
    businessModel.listPhotos(biz.id),
    // "Your number" on the line when this account or device already holds one.
    ticketModel.activeForViewer(lines.map((l) => l.id), { customerId, deviceHash: req.deviceHash }),
  ]);
  const summaryById = Object.fromEntries(summaries.map((s) => [s.id, s]));
  const nextByLine = Object.fromEntries(lines.map((line, i) => [line.id, nextDates[i]]));
  const myTicket = Object.fromEntries(mine.map((x) => [x.lineId, x]));
  const waitingNow = summaries.reduce((sum, s) => sum + (s.waiting ?? 0), 0);

  res.render('pages/public/profile', {
    title: biz.name,
    business: biz,
    branch,
    logo: mediaUrl(biz.logoPath),
    cover: mediaUrl(biz.coverPath),
    category: biz.category ? t(`categories.${biz.category}`) : null,
    lines: lines.map((line) => ({
      ...line,
      summary: summaryById[line.id],
      policyText: lineService.policyText(line),
      myTicket: myTicket[line.id] ?? null,
    })),
    services: services.map((s) => ({
      ...s,
      total: formatMoney(s.price.total, SERVICE_CURRENCY),
      nextDate: nextByLine[s.lineId] ?? null,
    })),
    platformFee: services.length ? feeNote(services[0].price.platformFee) : null,
    photos: photos.map((p) => ({ id: p.id, url: mediaUrl(p.path) })),
    stats: {
      bookings: biz.bookingsCount,
      rating: biz.ratingCount ? Number(biz.ratingAvg) : null,
      reviews: biz.ratingCount,
      waiting: waitingNow,
    },
    reviews,
    hours,
    today: todayHoursText(hours, branch.timezone),
    pin: branch.latitude != null && branch.longitude != null ? { lat: Number(branch.latitude), lng: Number(branch.longitude) } : null,
    map: { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION },
    isCustomer: Boolean(customerId),
    loginHere: `/login?next=${encodeURIComponent(req.originalUrl)}`,
    tab: ['lines', 'services', 'photos', 'reviews', 'info'].includes(req.query.tab) ? req.query.tab : null,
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

/** JSON for the live counters on the company page (no personal data). */
export async function branchState(req, res) {
  const { branch } = await loadBranch(req.params.slug);
  const lines = await lineModel.listByBranch(branch.id, { activeOnly: true });
  const summaries = await Promise.all(lines.map((line) => lineService.publicLineSummary(line, branch)));
  res.json({ lines: summaries, updatedAt: new Date().toISOString() });
}

export async function branchEvents(req, res) {
  const { branch } = await loadBranch(req.params.slug);
  realtime.subscribe(req, res, [`branch:${branch.id}`]);
}
