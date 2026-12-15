// Customer phone/OTP login, first-time name, staff login and logout.
import * as otp from '../services/otp.service.js';
import * as auth from '../services/auth.service.js';
import * as businessService from '../services/business.service.js';
import * as planService from '../services/plan.service.js';
import { loginSession, logoutSession } from '../middleware/auth.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import { safeNext, clientIp } from '../utils/http.js';
import { t } from '../locales/index.js';
import { COMPANY_CATEGORIES } from '../config/constants.js';
import { resumePendingBooking } from './booking.controller.js';

const STAFF_HOME = { platform_admin: '/admin', business_owner: '/owner' };

export function showLogin(req, res) {
  if (req.user?.role === 'customer') return res.redirect(safeNext(req.query.next, '/me'));
  res.render('pages/public/login', { title: t('auth.customerTitle'), next: safeNext(req.query.next, '') });
}

export async function requestCode(req, res) {
  const { phone, next } = parse(v.phoneLogin, req.body);
  await otp.requestCode(phone, clientIp(req));
  req.session.pendingPhone = phone;
  req.flash('success', t('auth.codeSent'));
  res.redirect(`/login/verify${next ? `?next=${encodeURIComponent(safeNext(next))}` : ''}`);
}

export async function showVerify(req, res) {
  const phone = req.session.pendingPhone;
  if (!phone) return res.redirect('/login');
  res.render('pages/public/verify', {
    title: t('auth.verifyTitle'),
    phone,
    next: safeNext(req.query.next, ''),
    resendIn: await otp.secondsUntilResend(phone),
  });
}

export async function resendCode(req, res) {
  const phone = req.session.pendingPhone;
  if (!phone) return res.redirect('/login');
  await otp.requestCode(phone, clientIp(req));
  req.flash('success', t('auth.codeSent'));
  res.redirect(`/login/verify${req.body.next ? `?next=${encodeURIComponent(safeNext(req.body.next))}` : ''}`);
}

export async function verifyCode(req, res) {
  const phone = req.session.pendingPhone;
  if (!phone) return res.redirect('/login');
  const { code, next } = parse(v.otpVerify, req.body);
  await otp.verifyCode(phone, code);
  const user = await auth.customerFromVerifiedPhone(phone);
  await loginSession(req, user.id);
  const target = safeNext(next, '/me');
  if (!user.name) return res.redirect(`/welcome?next=${encodeURIComponent(target)}`);
  // A visitor who chose a time before signing in goes straight to paying for it.
  res.redirect((await resumePendingBooking(req, user)) ?? target);
}

export function showWelcome(req, res) {
  res.render('pages/public/welcome', { title: t('auth.welcomeTitle'), next: safeNext(req.query.next, '/me') });
}

export async function saveWelcome(req, res) {
  const { name, next } = parse(v.welcome, req.body);
  const user = await auth.setCustomerName(req.user.id, name);
  res.redirect((await resumePendingBooking(req, user)) ?? safeNext(next, '/me'));
}

export function showStaffLogin(req, res) {
  if (req.user && STAFF_HOME[req.user.role]) return res.redirect(STAFF_HOME[req.user.role]);
  res.render('pages/public/staff-login', { title: t('auth.staffTitle'), next: safeNext(req.query.next, '') });
}

export async function staffLogin(req, res) {
  const { identifier, password, next } = parse(v.staffLogin, req.body);
  const user = await auth.staffLogin(identifier, password);
  await loginSession(req, user.id);
  req.session.cookie.maxAge = 12 * 3600_000; // staff sessions are shorter than customer sessions
  res.redirect(safeNext(next, STAFF_HOME[user.role]));
}

export async function logout(req, res) {
  await logoutSession(req);
  res.clearCookie('sid');
  res.redirect('/');
}

// ── Business sign-up ─────────────────────────────────────────────

export async function showRegister(req, res) {
  if (req.user?.role === 'business_owner') return res.redirect('/owner/plan');
  const plans = await planService.listPublic();
  // The landing page's "your company link" box sends ?slug=… to prefill the link field.
  const slug = String(req.query.slug ?? '').trim().toLowerCase();
  res.render('pages/public/register', {
    title: t('register.title'),
    plans,
    selectedPlan: String(req.query.plan ?? ''),
    categories: COMPANY_CATEGORIES.map((key) => [key, t(`categories.${key}`)]),
    prefillSlug: /^[a-z0-9-]{3,50}$/.test(slug) ? slug : '',
  });
}

export async function register(req, res) {
  const data = parse(v.registerBusiness, req.body);
  const { owner } = await businessService.register(data, clientIp(req));
  await loginSession(req, owner.id);
  req.flash('success', t('register.welcome'));
  res.redirect(data.plan ? `/owner/plan/${data.plan}/pay` : '/owner/plan');
}
