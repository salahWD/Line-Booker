// Public pages: the landing page (service + plans + business search), a company's own page
// (site.com/<company>: its branches as cards) and the branch page (book a date / take a number).
import * as branchModel from '../models/branch.model.js';
import * as businessModel from '../models/business.model.js';
import * as lineModel from '../models/line.model.js';
import * as ticketModel from '../models/ticket.model.js';
import * as lineService from '../services/line.service.js';
import * as reviewService from '../services/review.service.js';
import * as planService from '../services/plan.service.js';
import * as availability from '../services/availability.service.js';
import * as realtime from '../services/realtime.service.js';
import { RESERVED_SLUGS } from '../config/constants.js';
import { env } from '../config/env.js';
import { notFound } from '../utils/errors.js';
import { nowIn, hhmm, todayIn, addDays } from '../utils/dates.js';
import { branchPath, companyPath, isSingleBranch } from '../utils/links.js';
import { t } from '../locales/ar.js';

export async function home(req, res) {
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  const [plans, results] = await Promise.all([planService.listPublic(), q ? businessModel.searchLive(q) : null]);
  // A free plan with a duration is the landing page's one hard fact ("start free for N days").
  const freePlan = plans.find((p) => Number(p.price) <= 0) ?? null;
  res.render('pages/public/landing', {
    layout: 'layouts/landing',
    title: t('landing.title'),
    plans,
    q,
    results,
    freePlan,
    siteHost: new URL(env.APP_URL).host,
  });
}

/** Today's opening hours of a branch as text ("09:00–17:00" or "closed today"). */
function todayHoursText(rows, timezone) {
  const now = nowIn(timezone);
  const today = (rows ?? []).filter((h) => h.weekday === now.weekday);
  if (!rows?.length) return { text: t('company.noHours'), open: null };
  if (!today.length) return { text: t('company.closedToday'), open: false };
  const time = now.toFormat('HH:mm:ss');
  const open = today.some((h) => h.openTime <= time && time < h.closeTime);
  return { text: today.map((h) => `${hhmm(h.openTime)}–${hhmm(h.closeTime)}`).join('، '), open };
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

/** Branch page: one row per line (service) with its two actions: take a number now, or book a date. */
async function renderBranch(req, res, business, branch) {
  const lines = await lineModel.listByBranch(branch.id, { activeOnly: true });
  const customerId = req.user?.role === 'customer' ? req.user.id : null;
  const [summaries, nextDates, hours, reviews, ratings, mine] = await Promise.all([
    Promise.all(lines.map((line) => lineService.publicLineSummary(line, branch))),
    Promise.all(lines.map((line) => nextBookable(line, branch))),
    branchModel.listHours(branch.id),
    reviewService.listForBranch(branch.id, 10),
    reviewService.ratingByBranch([branch.id]),
    // "Your number" on the line card when this account or device already holds one.
    ticketModel.activeForViewer(lines.map((l) => l.id), { customerId, deviceHash: req.deviceHash }),
  ]);
  const summaryById = Object.fromEntries(summaries.map((s) => [s.id, s]));
  const myTicket = Object.fromEntries(mine.map((x) => [x.lineId, x]));
  res.render('pages/public/branch', {
    title: isSingleBranch(business) ? business.name : `${branch.name} — ${business.name}`,
    branch,
    business,
    businessName: business.name,
    companyLink: isSingleBranch(business) ? null : companyPath(business),
    lines: lines.map((line, i) => ({
      ...line,
      summary: summaryById[line.id],
      nextDate: nextDates[i],
      policyText: lineService.policyText(line),
      myTicket: myTicket[line.id] ?? null,
    })),
    isCustomer: Boolean(customerId),
    loginHere: `/login?next=${encodeURIComponent(req.originalUrl)}`,
    hours,
    today: todayHoursText(hours, branch.timezone),
    reviews,
    rating: ratings[branch.id],
  });
}

const looksLikeCompany = (slug) => /^[a-z0-9-]{3,50}$/.test(slug) && !RESERVED_SLUGS.has(slug);

/** site.com/<company>: the company page, or straight to the branch for a one-branch plan. */
export async function company(req, res, next) {
  const slug = String(req.params.companySlug).toLowerCase();
  if (!looksLikeCompany(slug)) return next();
  const business = await businessModel.findLiveBySlug(slug);
  if (!business) return next();

  const branches = await branchModel.listActiveByBusiness(business.id);
  if (isSingleBranch(business) && branches.length) return renderBranch(req, res, business, branches[0]);

  const [hoursMap, lines, ratings] = await Promise.all([
    branchModel.hoursByBranch(branches.map((b) => b.id)),
    lineModel.listByBranchIds(branches.map((b) => b.id), { activeOnly: true }),
    reviewService.ratingByBranch(branches.map((b) => b.id)),
  ]);
  const waiting = await ticketModel.waitingCounts(lines.map((l) => l.id));
  const cards = branches.map((b) => {
    const branchLines = lines.filter((l) => l.branchId === b.id);
    return {
      ...b,
      href: branchPath(business, b),
      today: todayHoursText(hoursMap[b.id], b.timezone),
      lineCount: branchLines.length,
      waiting: branchLines.reduce((sum, l) => sum + (waiting[l.id] ?? 0), 0),
      rating: ratings[b.id] ?? null,
    };
  });
  res.render('pages/public/company', { title: business.name, business, cards });
}

/** site.com/<company>/<branch> */
export async function companyBranch(req, res, next) {
  const slug = String(req.params.companySlug).toLowerCase();
  if (!looksLikeCompany(slug)) return next();
  const business = await businessModel.findLiveBySlug(slug);
  if (!business) return next();
  const found = await branchModel.findPublicBySlug(String(req.params.branchSlug).toLowerCase());
  if (!found || found.branch.businessId !== business.id) return next();
  return renderBranch(req, res, business, found.branch);
}

async function loadBranch(slug) {
  const found = await branchModel.findPublicBySlug(String(slug));
  if (!found) throw notFound();
  return found;
}

/** Old branch links (/b/<branch>, QR posters) keep working: they move to the company link. */
export async function branchPage(req, res) {
  const { branch, business } = await loadBranch(req.params.slug);
  res.redirect(301, branchPath(business, branch));
}

/** JSON for the live counters on the branch page (no personal data). */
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
