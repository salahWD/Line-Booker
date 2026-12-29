// Checks the critical workflows against the real database (run: `npm run check`).
// It creates its own isolated companies/users, runs the checks through the same services
// the HTTP routes use, then deletes everything it created. Demo data is not touched.
//
//   1. Company isolation
//   2. Simultaneous bookings (no overbooking) + time released on expiry / rejection / cancel / decline
//   3. Booking rules: one booking per department per day, closed or too-soon times, reschedule
//   4. Attendance: only after the start time, corrections, the day close
//   5. Note privacy
//   6. Payment confirmation permissions, then the clinic accepts (cash, decline, undecided bookings)
//   7. Approval (company sign-up → admin approval), one place + one department per company
//   8. The booking steps over HTTP (cookies, CSRF, login in the middle, pay step, transfer)
//   9. Prices: consultation price per department, the clinic's commission, settlement, reports
//  10. Search ranking: stats, most booked, top rated (Bayesian), nearest, live companies only
//  11. The one reminder, 15 minutes before an appointment
//  12. Payment numbers: one transfer pays once, no receipt needed, nothing confirmed without the admin
//  13. Services: private (never public), picked by the doctor, booked at the offer's price
//  14. Cancel / move requests decided by the company, the held new time, refunds
//  15. Translations: English has every Arabic key
import './lib/use-mock-payments.js'; // first: before config/env.js reads PAYMENT_PROVIDER
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import { pool } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import * as userModel from '../src/models/user.model.js';
import * as businessModel from '../src/models/business.model.js';
import * as branchModel from '../src/models/branch.model.js';
import * as departmentModel from '../src/models/department.model.js';
import * as slotModel from '../src/models/slot.model.js';
import * as serviceModel from '../src/models/service.model.js';
import * as appointmentModel from '../src/models/appointment.model.js';
import * as paymentModel from '../src/models/payment.model.js';
import { mockPaymentProvider as mockWhish } from '../src/integrations/payment/index.js';
import { whishPaymentProvider } from '../src/integrations/payment/whish.provider.js';
import * as access from '../src/services/access.service.js';
import * as appointments from '../src/services/appointment.service.js';
import * as payments from '../src/services/payment.service.js';
import * as notes from '../src/services/note.service.js';
import * as businessService from '../src/services/business.service.js';
import * as siteService from '../src/services/site.service.js';
import * as catalog from '../src/services/catalog.service.js';
import * as settings from '../src/services/settings.service.js';
import * as reports from '../src/services/report.service.js';
import * as reviews from '../src/services/review.service.js';
import * as availability from '../src/services/availability.service.js';
import * as offers from '../src/services/offer.service.js';
import * as changeRequests from '../src/services/change-request.service.js';
import * as inbox from '../src/services/inbox.service.js';
import * as notificationModel from '../src/models/notification.model.js';
import ar from '../src/locales/ar.js';
import en from '../src/locales/en.js';
import { registerBusiness } from '../src/validators/customer.validators.js';
import { randomToken } from '../src/utils/codes.js';
import { t } from '../src/locales/index.js';
import { app } from '../src/app.js';

const TZ = 'Asia/Beirut';
const tag = Date.now().toString(36);
const created = { businesses: [], users: [], sessions: [] };
let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}\n      ${err.message}`);
  }
}

/** Expects the promise to fail with an HTTP-like status. */
async function rejectsWith(promise, status) {
  try {
    await promise;
  } catch (err) {
    assert.equal(err.status, status, `expected ${status}, got ${err.status} (${err.message})`);
    return;
  }
  assert.fail(`expected an error with status ${status}, but it succeeded`);
}

const cents = (value) => Math.round(Number(value) * 100);

// ─── Fixtures ────────────────────────────────────────────────────────────────

let phoneCounter = 0;
async function user(role, extra = {}) {
  phoneCounter += 1;
  const u = await userModel.create({
    role,
    name: `${role}-${tag}-${phoneCounter}`,
    phone: `+9618${String(Date.now() % 100000).padStart(5, '0')}${String(phoneCounter).padStart(2, '0')}`.slice(0, 13),
    ...extra,
  });
  created.users.push(u.id);
  return u;
}

/** A company; `live` = approved by the platform admin (it shows in search and can be booked). */
async function business(name, { live = true, ...fields } = {}) {
  const b = await businessModel.create({ name: `${name} ${tag}`, slug: `check-${tag}-${created.businesses.length}`, approvedAt: live ? new Date() : null, ...fields });
  created.businesses.push(b.id);
  return b;
}

/** The company's one place of business. */
async function site(biz, fields = {}) {
  return branchModel.create({
    businessId: biz.id,
    name: biz.name,
    slug: `check-${tag}-${randomToken(4).toLowerCase()}`,
    city: 'بيروت',
    timezone: TZ,
    minNoticeMinutes: 0,
    ...fields,
  });
}

async function department(br, fields = {}) {
  return departmentModel.create({ businessId: br.businessId, branchId: br.id, name: `قسم ${tag}`, ...fields });
}

/** A private service of the clinic (picked by the doctor for a patient). */
async function service(dep, fields = {}) {
  return serviceModel.create({ businessId: dep.businessId, branchId: dep.branchId, departmentId: dep.id, name: `خدمة ${tag}`, price: '10.00', kind: 'procedure', ...fields });
}

async function slotAt(dep, startsAt, capacity = 1) {
  const dt = DateTime.fromJSDate(startsAt).setZone(TZ);
  await slotModel.insertMany([
    {
      businessId: dep.businessId,
      branchId: dep.branchId,
      departmentId: dep.id,
      startsAt,
      localDate: dt.toISODate(),
      localTime: dt.toFormat('HH:mm'),
      durationMinutes: 20,
      capacity,
    },
  ]);
  const [rows] = await pool.query('select id from appointment_slots where department_id = ? and starts_at = ?', [dep.id, startsAt]);
  return rows[0].id;
}

/** Runs a query and returns its rows. */
const query = async (text, params) => (await pool.query(text, params))[0];

// Each check books on its own day (a customer may hold only one active appointment per department per day).
const dayAt = (daysAhead, hh = 10, mm = 0) => DateTime.now().setZone(TZ).plus({ days: daysAhead }).set({ hour: hh, minute: mm, second: 0, millisecond: 0 }).toJSDate();

async function cleanup() {
  // :biz = business ids, :users = user ids (0 keeps "in (…)" valid when a list is empty).
  const biz = created.businesses.length ? created.businesses : [0];
  const users = created.users.length ? created.users : [0];
  const q = (text) => pool.query(text.replaceAll(':biz', pool.escape(biz)).replaceAll(':users', pool.escape(users)));
  await q(`delete from notifications where user_id in (:users)
           or appointment_id in (select id from appointments where business_id in (:biz))`);
  await q('delete from notes where business_id in (:biz) or author_id in (:users)');
  await q('delete from reviews where business_id in (:biz)');
  await q('delete from payments where appointment_id in (select id from appointments where business_id in (:biz))');
  await q('delete from change_requests where business_id in (:biz)');
  await q('update appointments set offer_id = null where business_id in (:biz)');
  await q('delete from procedure_offers where business_id in (:biz)');
  await q('delete from appointments where business_id in (:biz)');
  await q('delete from appointment_slots where business_id in (:biz)');
  await q('delete from services where business_id in (:biz)');
  await q('delete from departments where business_id in (:biz)');
  await q('delete from push_tokens where user_id in (:users)');
  if (created.sessions.length) await pool.query('delete from sessions where sid in (?)', [created.sessions]);
  await q('delete from audit_logs where business_id in (:biz) or actor_user_id in (:users)');
  await q('delete from branch_hours where branch_id in (select id from branches where business_id in (:biz))');
  await q('delete from branches where business_id in (:biz)');
  await q('delete from otp_codes where phone in (select phone from users where id in (:users))');
  await q('delete from users where id in (:users)');
  await q('delete from businesses where id in (:biz)');
}

/** A tiny browser for the HTTP checks: keeps cookies, never follows redirects. */
function browser(base) {
  const cookies = new Map();
  return {
    cookies,
    async request(path, { method = 'GET', form, referer, headers: extra = {} } = {}) {
      const headers = { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...extra };
      if (referer) headers.referer = base + referer; // a browser sends the page the form was on
      let body;
      if (form) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(form);
      }
      const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(';');
        const eq = pair.indexOf('=');
        cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      const sid = cookies.get('sid');
      if (sid) {
        const id = decodeURIComponent(sid).replace(/^s:/, '').replace(/\.[^.]*$/, '');
        if (!created.sessions.includes(id)) created.sessions.push(id);
      }
      return { status: res.status, location: res.headers.get('location'), headers: res.headers, html: await res.text() };
    },
  };
}

const csrfOf = (html) => html.match(/name="csrf-token" content="([^"]+)"/)?.[1];

// ─── Setup ───────────────────────────────────────────────────────────────────

/** Two companies (A, B) with one place each; A has two departments (consultation prices), plus customers. */
async function createFixtures() {
  const admin = await user('platform_admin');
  const bizA = await business('مؤسسة الفحص أ');
  const bizB = await business('مؤسسة الفحص ب');
  const ownerA = await user('business_owner', { businessId: bizA.id });
  const ownerB = await user('business_owner', { businessId: bizB.id });
  const siteA = await site(bizA);
  const siteB = await site(bizB);
  const depA1 = await department(siteA, { name: `عيادة الأطفال ${tag}`, consultationPrice: '10.00' });
  const depA2 = await department(siteA, { name: `المختبر ${tag}`, sortOrder: 1, consultationPrice: '5.00' });
  const depB = await department(siteB, { consultationPrice: '7.00' });
  const serviceA1 = await service(depA1, { name: `معاينة ${tag}`, price: '10.00' });
  const serviceA2 = await service(depA2, { name: `تحليل ${tag}`, price: '5.00' });
  const serviceB = await service(depB, { price: '7.00' });

  const customers = [];
  for (let i = 0; i < 46; i += 1) customers.push(await user('customer', { name: `زبون ${i + 1}` }));

  return { admin, bizA, bizB, ownerA, ownerB, siteA, siteB, depA1, depA2, depB, serviceA1, serviceA2, serviceB, customers };
}

console.log(`\nCritical workflow checks (fixtures tagged "${tag}")\n`);

try {
  const fx = await createFixtures();
  const { admin, bizA, bizB, ownerA, ownerB, siteA, siteB, depA1, depA2, depB, serviceA1, serviceA2, serviceB, customers } = fx;
  const fee = await settings.platformFee();

  const ownerOf = (dep) => (dep.businessId === bizA.id ? ownerA : ownerB);
  /** Pays a held booking through the (mock) Whish page: returns { externalId, status }. */
  async function payOnline(customer, reference, outcome = 'success') {
    const started = await payments.startOnlinePayment(customer, reference);
    const externalId = started.url.split('/').pop();
    mockWhish.settle(externalId, outcome);
    return { externalId, status: await payments.verify(await paymentModel.findByExternalId(externalId)) };
  }
  /** Books a consultation and pays online: Whish says success → the clinic accepts. */
  async function bookPaid(customer, dep, slotId) {
    const held = await appointments.hold(customer, dep.id, { slotId });
    if (held.status === 'held') await payOnline(customer, held.reference);
    await appointments.acceptByClinic(ownerOf(dep), held.id);
    return appointmentModel.findById(held.id);
  }

  // ─── 1. Isolation ──────────────────────────────────────────────────────────
  console.log('1. Company isolation');
  const sampleSlot = await slotAt(depA1, dayAt(5));
  const sample = await appointments.hold(customers[0], depA1.id, { slotId: sampleSlot });

  await check("another company's owner cannot load a department or its times (404)", async () => {
    await rejectsWith(access.getDepartmentForOwner(ownerB, depA1.id), 404);
    await rejectsWith(availability.daySlots(ownerB, depA1.id, DateTime.now().setZone(TZ).toISODate()), 404);
    await rejectsWith(availability.generateSlots(ownerB, depA1.id, { fromDate: '2030-01-01', toDate: '2030-01-02', weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '09:00', endTime: '10:00', slotMinutes: 30, capacity: 1 }), 404);
    await rejectsWith(availability.setSlotOpen(ownerB, sampleSlot, false), 404);
  });
  await check("another company's owner cannot view, cancel or mark the appointment (404)", async () => {
    await rejectsWith(appointments.staffView(ownerB, sample.id), 404);
    await rejectsWith(appointments.cancelByStaff(ownerB, sample.id, 'x'), 404);
    await rejectsWith(appointments.markAttendance(ownerB, sample.id, 'attended'), 404);
  });
  await check("another company's owner cannot add notes (404)", () => rejectsWith(notes.addStaffNote(ownerB, sample.id, 'internal', 'x'), 404));
  await check("an owner reaches only their company's one place and its departments", async () => {
    assert.deepEqual(await access.accessibleBranchIds(ownerA), [siteA.id]);
    assert.deepEqual(await access.accessibleBranchIds(ownerB), [siteB.id]);
    const { departments } = await siteService.listDepartments(ownerA);
    assert.deepEqual(departments.map((d) => d.id).sort(), [depA1.id, depA2.id].sort());
  });
  await check("an owner's appointment list holds only their own company's bookings", async () => {
    const list = await appointments.listForStaff(ownerB, {});
    assert.ok(!list.some((r) => r.appointment.id === sample.id));
  });
  await check("customer cannot view another customer's appointment (404)", () => rejectsWith(appointments.customerView(customers[1], sample.reference), 404));

  // ─── 2. Simultaneous bookings ──────────────────────────────────────────────
  console.log('2. Simultaneous bookings');
  await check('20 parallel bookings on a capacity-1 time → exactly 1 succeeds', async () => {
    const slotId = await slotAt(depA1, dayAt(1), 1);
    const results = await Promise.allSettled(customers.slice(2, 22).map((c) => appointments.hold(c, depA1.id, { slotId })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    assert.equal(ok.length, 1, `${ok.length} bookings succeeded`);
    assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.status === 409), 'losers get 409');
    assert.equal((await slotModel.findById(slotId)).reservedCount, 1);
  });
  await check('20 parallel bookings on a capacity-3 time → exactly 3 succeed', async () => {
    const slotId = await slotAt(depA1, dayAt(2), 3);
    const results = await Promise.allSettled(customers.slice(2, 22).map((c) => appointments.hold(c, depA1.id, { slotId })));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
    assert.equal((await slotModel.findById(slotId)).reservedCount, 3);
  });
  await check('an expired unpaid hold releases the time so someone else can book it', async () => {
    const slotId = await slotAt(depA1, dayAt(3), 1);
    const held = await appointments.hold(customers[2], depA1.id, { slotId });
    await rejectsWith(appointments.hold(customers[3], depA1.id, { slotId }), 409);
    await appointmentModel.update(held.id, { holdExpiresAt: new Date(Date.now() - 1000) });
    assert.equal(await appointments.expireHold(held.id), true);
    assert.equal((await appointmentModel.findById(held.id)).status, 'expired');
    assert.equal((await slotModel.findById(slotId)).reservedCount, 0);
    assert.equal((await appointments.hold(customers[3], depA1.id, { slotId })).status, 'held');
  });
  await check('a failed Whish payment leaves the booking unpaid with its time held; paying again works', async () => {
    const slotId = await slotAt(depA1, dayAt(4), 1);
    const held = await appointments.hold(customers[4], depA1.id, { slotId });
    assert.equal((await payOnline(customers[4], held.reference, 'failure')).status, 'failed');
    const after = await appointmentModel.findById(held.id);
    assert.equal(after.status, 'held');
    assert.equal(after.paymentStatus, 'unpaid');
    assert.equal((await slotModel.findById(slotId)).reservedCount, 1);
    assert.equal((await payOnline(customers[4], held.reference)).status, 'success', 'a new try right after a failed one');
    assert.equal((await appointmentModel.findById(held.id)).status, 'pending');
  });
  await check('cancelling (customer or company) releases the time', async () => {
    const slotOne = await slotAt(depA2, dayAt(4), 1);
    const byCustomer = await appointments.hold(customers[5], depA2.id, { slotId: slotOne });
    await appointments.cancelByCustomer(customers[5], byCustomer.reference);
    assert.equal((await slotModel.findById(slotOne)).reservedCount, 0);
    const byCompany = await bookPaid(customers[6], depA2, slotOne);
    await appointments.cancelByStaff(ownerA, byCompany.id, 'الطبيب مسافر');
    assert.equal((await appointmentModel.findById(byCompany.id)).status, 'cancelled');
    assert.equal((await slotModel.findById(slotOne)).reservedCount, 0);
    await rejectsWith(appointments.cancelByStaff(ownerA, byCompany.id, 'مرة ثانية'), 409);
  });

  // ─── 3. Booking rules ──────────────────────────────────────────────────────
  console.log('3. Booking rules');
  await check('one active booking per customer per department per day (409); another department is fine', async () => {
    const first = await slotAt(depA1, dayAt(10, 9), 1);
    const second = await slotAt(depA1, dayAt(10, 11), 1);
    const other = await slotAt(depA2, dayAt(10, 12), 1);
    await appointments.hold(customers[7], depA1.id, { slotId: first });
    await rejectsWith(appointments.hold(customers[7], depA1.id, { slotId: second }), 409);
    assert.equal((await slotModel.findById(second)).reservedCount, 0, 'the refused booking reserved nothing');
    assert.equal((await appointments.hold(customers[7], depA2.id, { slotId: other })).status, 'held');
  });
  await check("a time of another department or company cannot be booked in this department (404)", async () => {
    const lab = await slotAt(depA2, dayAt(11), 1);
    await rejectsWith(appointments.hold(customers[8], depA1.id, { slotId: lab }), 404);
    const elsewhere = await slotAt(depB, dayAt(11), 1);
    await rejectsWith(appointments.hold(customers[8], depA1.id, { slotId: elsewhere }), 404);
  });
  await check('a closed time, or one inside the minimum notice, cannot be booked', async () => {
    const closed = await slotAt(depA1, dayAt(12), 1);
    await availability.setSlotOpen(ownerA, closed, false);
    await rejectsWith(appointments.hold(customers[8], depA1.id, { slotId: closed }), 409);
    await branchModel.update(siteA.id, { minNoticeMinutes: 60 * 24 * 30 });
    try {
      await rejectsWith(appointments.hold(customers[8], depA1.id, { slotId: await slotAt(depA1, dayAt(13), 1) }), 400);
    } finally {
      await branchModel.update(siteA.id, { minNoticeMinutes: 0 });
    }
  });
  await check('an inactive department cannot be booked (404)', async () => {
    const dep = await department(siteA, { name: `موقوف ${tag}`, isActive: false, consultationPrice: '10.00' });
    await rejectsWith(appointments.hold(customers[9], dep.id, { slotId: await slotAt(dep, dayAt(14), 1) }), 404);
  });
  await check('an unpaid booking is moved at once: the old time is released, the new one reserved', async () => {
    const from = await slotAt(depA1, dayAt(15, 9), 1);
    const to = await slotAt(depA1, dayAt(16, 9), 1);
    const held = await appointments.hold(customers[10], depA1.id, { slotId: from });
    const moved = await appointments.reschedule(customers[10], held.reference, to);
    assert.equal(moved.slotId, to);
    assert.equal((await slotModel.findById(from)).reservedCount, 0);
    assert.equal((await slotModel.findById(to)).reservedCount, 1);
  });
  await check('a paid booking is moved only through a request the company approves (the payment is kept)', async () => {
    const from = await slotAt(depA1, dayAt(15, 11), 1);
    const to = await slotAt(depA1, dayAt(16, 11), 1);
    const booked = await bookPaid(customers[24], depA1, from);
    await rejectsWith(appointments.reschedule(customers[24], booked.reference, to), 400);
    const req = await changeRequests.request(customers[24], booked.reference, { type: 'reschedule', slotId: to });
    assert.equal((await slotModel.findById(to)).reservedCount, 1, 'the new time is held for the request');
    assert.equal((await appointmentModel.findById(booked.id)).slotId, from, 'nothing moves before the approval');
    const moved = await changeRequests.approve(ownerA, req.id);
    assert.equal(moved.slotId, to);
    assert.equal(moved.paymentStatus, 'confirmed');
    assert.equal((await slotModel.findById(from)).reservedCount, 0);
    assert.equal((await slotModel.findById(to)).reservedCount, 1);
  });
  await check('the free days and times shown to customers are only open, future, not-full times', async () => {
    const dep = await department(siteA, { name: `أوقات ${tag}` });
    const full = await slotAt(dep, dayAt(2, 9), 1);
    const open = await slotAt(dep, dayAt(2, 10), 1);
    const closed = await slotAt(dep, dayAt(2, 11), 1);
    await slotModel.reserve(full);
    await slotModel.setOpen(closed, false);
    const date = DateTime.fromJSDate(dayAt(2)).setZone(TZ).toISODate();
    const slots = await availability.bookableSlots(dep, siteA, date);
    assert.deepEqual(slots.map((s) => s.id), [open]);
    const dates = await availability.bookableDates(dep, siteA);
    assert.deepEqual(dates.map((d) => d.date), [date]);
  });

  // ─── 4. Attendance ─────────────────────────────────────────────────────────
  console.log('4. Attendance');
  await check('attendance cannot be marked before the start time (400)', async () => {
    const booked = await bookPaid(customers[11], depA1, await slotAt(depA1, dayAt(17), 1));
    await rejectsWith(appointments.markAttendance(ownerA, booked.id, 'attended'), 400);
  });
  await check('after the start: attended → completed; it can be corrected to no-show and back', async () => {
    const booked = await bookPaid(customers[12], depA1, await slotAt(depA1, dayAt(18), 1));
    await appointmentModel.update(booked.id, { startsAt: new Date(Date.now() - 10 * 60_000) });
    assert.equal((await appointments.markAttendance(ownerA, booked.id, 'attended')).status, 'completed');
    assert.equal((await appointments.markAttendance(ownerA, booked.id, 'no_show')).status, 'no_show');
    assert.equal((await appointments.markAttendance(ownerA, booked.id, 'attended')).status, 'completed');
    await rejectsWith(appointments.markAttendance(ownerA, booked.id, 'attended'), 409);
  });
  await check('an unpaid hold cannot be marked attended (409)', async () => {
    const held = await appointments.hold(customers[13], depA1.id, { slotId: await slotAt(depA1, dayAt(19), 1) });
    await appointmentModel.update(held.id, { startsAt: new Date(Date.now() - 10 * 60_000) });
    await rejectsWith(appointments.markAttendance(ownerA, held.id, 'attended'), 409);
  });
  await check('the day close counts unmarked confirmed bookings of past days as attended, not today\'s', async () => {
    const past = await bookPaid(customers[14], depA2, await slotAt(depA2, dayAt(20), 1));
    const today = await bookPaid(customers[15], depA2, await slotAt(depA2, dayAt(21), 1));
    const yesterday = DateTime.now().setZone(TZ).minus({ days: 1 });
    await appointmentModel.update(past.id, { startsAt: yesterday.toJSDate(), localDate: yesterday.toISODate() });
    await appointmentModel.update(today.id, { startsAt: new Date(Date.now() - 60_000), localDate: DateTime.now().setZone(TZ).toISODate() });
    await appointments.closePastDays(siteA);
    assert.equal((await appointmentModel.findById(past.id)).status, 'completed');
    assert.equal((await appointmentModel.findById(today.id)).status, 'confirmed');
  });

  // ─── 5. Note privacy ───────────────────────────────────────────────────────
  console.log('5. Note privacy');
  await check('customer view never contains internal notes', async () => {
    await notes.addStaffNote(ownerA, sample.id, 'internal', 'سري: للشركة فقط');
    await notes.addStaffNote(ownerA, sample.id, 'shared', 'مرئي للزبون');
    await notes.addCustomerNote(customers[0], sample.id, 'ملاحظة الزبون');
    const view = await appointments.customerView(customers[0], sample.reference);
    assert.deepEqual(view.notes.map((n) => n.kind).sort(), ['customer', 'shared']);
    assert.ok(!view.notes.some((n) => n.body.includes('سري')));
    const staff = await appointments.staffView(ownerA, sample.id);
    assert.equal(staff.notes.length, 3);
  });
  await check('customers cannot write internal or shared notes', async () => {
    await rejectsWith(notes.addStaffNote(customers[0], sample.id, 'internal', 'x'), 404);
    const note = await notes.addCustomerNote(customers[0], sample.id, 'y');
    assert.equal(note.kind, 'customer');
  });
  await check("customers cannot add notes to someone else's appointment", () => rejectsWith(notes.addCustomerNote(customers[1], sample.id, 'z'), 404));

  // ─── 6. Online payment (Whish Pay) ────────────────────────────────────────────
  console.log('6. Online payment (Whish Pay)');
  let attempt;
  await check("starting a Whish payment only opens Whish's page: the booking stays unpaid and its hold is stretched", async () => {
    const started = await payments.startOnlinePayment(customers[0], sample.reference);
    assert.match(started.url, /\/dev\/whish\/\d+$/, "the (mock) gateway's page");
    attempt = await paymentModel.findByExternalId(started.url.split('/').pop());
    assert.equal(attempt.status, 'pending');
    assert.equal(attempt.amount, sample.amountDue);
    const a = await appointmentModel.findById(sample.id);
    assert.equal(a.status, 'held');
    assert.equal(a.paymentStatus, 'unpaid');
    assert.ok(new Date(a.holdExpiresAt).getTime() > Date.now() + 14 * 60_000, 'time to pay on Whish');
  });
  await check('while Whish has not answered, nothing is paid; a callback with a wrong token is refused (404)', async () => {
    assert.equal(await payments.verify(attempt), 'pending');
    await rejectsWith(payments.handleCallback(attempt.externalId, 'forged'), 404);
    await rejectsWith(payments.handleCallback(attempt.externalId, payments.callbackToken(attempt.externalId + 1)), 404);
    assert.equal((await appointmentModel.findById(sample.id)).paymentStatus, 'unpaid');
  });
  await check('while its Whish link is open, paying again reopens the same Whish page (no second try) and cash is refused (400)', async () => {
    const again = await payments.startOnlinePayment(customers[0], sample.reference);
    assert.equal(String(again.externalId), String(attempt.externalId), 'the same attempt');
    const rows = await query('select count(*) as n from payments where appointment_id = ?', [sample.id]);
    assert.equal(Number(rows[0].n), 1, 'no second attempt');
    await rejectsWith(appointments.chooseCash(customers[0], sample.reference), 400);
  });
  await check("another customer can't check or pay someone else's booking (404)", async () => {
    await rejectsWith(payments.checkForCustomer(customers[1], sample.reference), 404);
    await rejectsWith(payments.startOnlinePayment(customers[1], sample.reference), 404);
  });
  await check("Whish's callback + status 'success' pays the booking once; it then waits for the clinic", async () => {
    mockWhish.settle(attempt.externalId, 'success');
    const token = payments.callbackToken(attempt.externalId);
    const results = await Promise.all([payments.handleCallback(attempt.externalId, token), payments.handleCallback(attempt.externalId, token), payments.checkForCustomer(customers[0], sample.reference, attempt.externalId)]);
    assert.ok(results.slice(0, 2).every((r) => r === 'success'));
    const a = await appointmentModel.findById(sample.id);
    assert.equal(a.status, 'pending', 'paid, not yet accepted by the clinic');
    assert.equal(a.paymentStatus, 'confirmed');
    assert.equal(a.paymentMethod, 'online');
    assert.ok(a.paymentConfirmedAt instanceof Date);
    assert.equal(a.holdExpiresAt, null);
    const rows = await query("select count(*) as n from appointment_events where type = 'payment_confirmed' and appointment_id = ?", [sample.id]);
    assert.equal(Number(rows[0].n), 1, 'applied once');
    assert.equal((await paymentModel.findById(attempt.id)).status, 'success');
  });
  await check('paid after the hold ended: the booking stays expired and the whole amount is due back', async () => {
    const held = await appointments.hold(customers[45], depA1.id, { slotId: await slotAt(depA1, dayAt(50), 1) });
    const started = await payments.startOnlinePayment(customers[45], held.reference);
    await appointmentModel.update(held.id, { holdExpiresAt: new Date(Date.now() - 1000) });
    assert.equal(await appointments.expireHold(held.id), true);
    const externalId = started.url.split('/').pop();
    mockWhish.settle(externalId, 'success');
    assert.equal(await payments.verify(await paymentModel.findByExternalId(externalId)), 'success');
    const a = await appointmentModel.findById(held.id);
    assert.equal(a.status, 'expired');
    assert.equal(a.paymentStatus, 'refund_due');
    assert.equal((await paymentModel.findByExternalId(externalId)).note, 'late');
  });
  await check('a second Whish payment for a booking already paid is marked as a duplicate to refund', async () => {
    const held = await appointments.hold(customers[43], depA1.id, { slotId: await slotAt(depA1, dayAt(51), 1) });
    const first = (await payments.startOnlinePayment(customers[43], held.reference)).url.split('/').pop();
    await query('update payments set created_at = ? where external_id = ?', [new Date(Date.now() - 8 * 60_000), first]);
    const second = await payOnline(customers[43], held.reference); // the first link is surely dead: a new try
    assert.equal(second.status, 'success');
    mockWhish.settle(first, 'success'); // …but the first one went through after all
    assert.equal(await payments.verify(await paymentModel.findByExternalId(first)), 'success');
    assert.equal((await paymentModel.findByExternalId(first)).note, 'duplicate');
    assert.equal((await appointmentModel.findById(held.id)).paymentStatus, 'confirmed');
  });
  await check('the job sweep settles payments whose callback never came', async () => {
    const held = await appointments.hold(customers[44], depA1.id, { slotId: await slotAt(depA1, dayAt(52), 1) });
    const externalId = (await payments.startOnlinePayment(customers[44], held.reference)).url.split('/').pop();
    await query('update payments set created_at = ?, checked_at = null where external_id = ?', [new Date(Date.now() - 2 * 60_000), externalId]);
    mockWhish.settle(externalId, 'success');
    assert.ok((await payments.checkPendingPayments()) >= 1);
    assert.equal((await appointmentModel.findById(held.id)).status, 'pending');
  });
  await check("only the clinic accepts a booking; another company's owner gets 404, twice is 409", async () => {
    await rejectsWith(appointments.acceptByClinic(ownerB, sample.id), 404);
    assert.ok((await appointments.countAwaitingClinic(ownerA)) >= 1, 'counted for the menu badge');
    const accepted = await appointments.acceptByClinic(ownerA, sample.id, '127.0.0.1');
    assert.equal(accepted.status, 'confirmed');
    assert.ok(accepted.confirmedAt instanceof Date);
    await rejectsWith(appointments.acceptByClinic(ownerA, sample.id), 409);
  });
  await check('cash at the clinic: no gateway; the booking waits for the clinic', async () => {
    const held = await appointments.hold(customers[39], depA1.id, { slotId: await slotAt(depA1, dayAt(47), 1) });
    const cash = await appointments.chooseCash(customers[39], held.reference);
    assert.equal(cash.status, 'pending');
    assert.equal(cash.paymentStatus, 'at_clinic');
    assert.equal(cash.paymentMethod, 'cash');
    assert.equal(cash.holdExpiresAt, null, 'the time stays reserved while the clinic decides');
    assert.equal((await appointments.acceptByClinic(ownerA, held.id)).status, 'confirmed');
  });
  await check('a clinic that does not take cash refuses the cash choice (400)', async () => {
    await branchModel.update(siteA.id, { acceptCash: false });
    try {
      const held = await appointments.hold(customers[40], depA1.id, { slotId: await slotAt(depA1, dayAt(48), 1) });
      await rejectsWith(appointments.chooseCash(customers[40], held.reference), 400);
    } finally {
      await branchModel.update(siteA.id, { acceptCash: true });
    }
  });
  await check('the clinic declining a paid booking cancels it, frees the time, and the full amount is due back', async () => {
    const slot = await slotAt(depA1, dayAt(49), 1);
    const held = await appointments.hold(customers[41], depA1.id, { slotId: slot });
    await payOnline(customers[41], held.reference);
    await rejectsWith(appointments.declineByClinic(ownerB, held.id, 'x'), 404);
    const declined = await appointments.declineByClinic(ownerA, held.id, 'لا يوجد طبيب');
    assert.equal(declined.status, 'cancelled');
    assert.equal(declined.paymentStatus, 'refund_due');
    assert.equal((await slotModel.findById(slot)).reservedCount, 0);
  });
  await check('a booking the clinic did not answer before its start is cancelled and its time freed', async () => {
    const slot = await slotAt(depA2, dayAt(49), 1);
    const held = await appointments.hold(customers[42], depA2.id, { slotId: slot });
    await appointments.chooseCash(customers[42], held.reference);
    await appointmentModel.update(held.id, { startsAt: new Date(Date.now() - 60_000) });
    await appointments.expireUndecided();
    const after = await appointmentModel.findById(held.id);
    assert.equal(after.status, 'cancelled');
    assert.equal((await slotModel.findById(slot)).reservedCount, 0);
  });
  await check('the pay step offers the Whish gateway with the exact amount', async () => {
    const held = await appointments.hold(customers[16], depA1.id, { slotId: await slotAt(depA1, dayAt(22), 1) });
    const view = await appointments.customerView(customers[16], held.reference);
    const checkout = await payments.checkout(view);
    assert.equal(checkout.gateway.ready, true);
    assert.equal(checkout.retryAt, null, 'no Whish link open yet');
    assert.equal(checkout.reference, held.reference);
    assert.ok(checkout.amount.includes(String(Number(held.amountDue))), checkout.amount);
  });

  // ─── 7. Approval, one place and one department per company ─────────────────
  console.log('7. Approval, one place and one department per company');
  const signup = await businessService.register(
    { companyName: `شركة ${tag}`, slug: `signup-${tag}`, category: 'clinic', ownerName: 'مالك', email: `signup-${tag}@check.test`, phone: null, password: 'Check-pass-2026' },
    '127.0.0.1',
  );
  created.businesses.push(signup.business.id);
  created.users.push(signup.owner.id);
  const newOwner = { ...signup.owner, businessName: signup.business.name };

  await check('a newly registered company is not public until the admin approves it', async () => {
    assert.equal(await businessModel.findLiveBySlug(signup.business.slug), null);
    assert.equal(businessModel.isLive(signup.business), false);
  });
  await check('company owners cannot approve companies (403)', () => rejectsWith(businessService.approve(newOwner, signup.business.id), 403));
  await check('admin approval makes the company public, audited; approving twice is 409', async () => {
    await businessService.approve(admin, signup.business.id, '127.0.0.1');
    assert.ok(await businessModel.findLiveBySlug(signup.business.slug), 'public after approval');
    const rows = await query("select count(*) as n from audit_logs where action = 'business.approve' and entity_id = ?", [signup.business.id]);
    assert.equal(Number(rows[0].n), 1);
    await rejectsWith(businessService.approve(admin, signup.business.id), 409);
  });
  await check('a new company gets exactly one place, named like it, with one department', async () => {
    const places = await query('select id, name from branches where business_id = ?', [signup.business.id]);
    assert.equal(places.length, 1);
    assert.equal(places[0].name, signup.business.name);
    const deps = await query('select name from departments where business_id = ?', [signup.business.id]);
    assert.deepEqual(deps.map((d) => d.name), [t('site.defaultDepartment')]);
    assert.equal((await siteService.siteFor(newOwner)).id, places[0].id);
  });
  await check('a company without a place gets exactly one, even on parallel first visits', async () => {
    const bizD = await business('مؤسسة دون مكان');
    const ownerD = await user('business_owner', { businessId: bizD.id });
    const found = await Promise.all([siteService.siteFor(ownerD), siteService.siteFor(ownerD), siteService.siteFor(ownerD)]);
    assert.equal(new Set(found.map((b) => b.id)).size, 1);
    const places = await query('select count(*) as n from branches where business_id = ?', [bizD.id]);
    assert.equal(Number(places[0].n), 1);
  });
  await check('reserved words cannot be company links', async () => {
    for (const slug of ['admin', 'login', 'register', 'owner', 'business', 'map', 'book', 'me']) {
      const result = registerBusiness.safeParse({ companyName: 'x', slug, ownerName: 'y', email: 'a@b.co', password: 'Check-pass-2026' });
      assert.equal(result.success, false, `${slug} must be refused`);
    }
  });

  // ─── 8. The booking steps over HTTP ────────────────────────────────────────
  console.log('8. Booking steps over HTTP');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const visitor = browser(base);
    const phoneLocal = `76${String(Date.now()).slice(-6)}`;
    const buyer = await user('customer', { name: 'زبون HTTP', phone: `+961${phoneLocal}` });
    const stepTime = await slotAt(depA1, dayAt(23, 9), 1);
    const stepDate = DateTime.fromJSDate(dayAt(23)).setZone(TZ).toISODate();
    let back;

    await check('HTTP: the company page lists its departments (no private service) with a booking button', async () => {
      const page = await visitor.request(`/${bizA.slug}`);
      assert.equal(page.status, 200);
      assert.ok(page.html.includes(depA1.name) && page.html.includes(depA2.name), 'departments listed');
      assert.ok(page.html.includes(`href="/book/${bizA.slug}/${depA1.id}"`), 'a department opens its times');
      assert.ok(!page.html.includes(serviceA1.name), 'private services never show');
      assert.ok(page.html.includes(`href="/book/${bizA.slug}"`), 'book button');
    });
    await check('HTTP: step 1 lists the departments; step 2 shows the free times of the chosen day', async () => {
      const step1 = await visitor.request(`/book/${bizA.slug}`);
      assert.equal(step1.status, 200);
      assert.ok(step1.html.includes('class="stepper"'));
      assert.ok(step1.html.includes(`/book/${bizA.slug}/${depA1.id}`));
      const step2 = await visitor.request(`/book/${bizA.slug}/${depA1.id}?date=${stepDate}`);
      assert.equal(step2.status, 200);
      assert.ok(step2.html.includes(`name="slotId" value="${stepTime}"`), 'the free time is offered');
      assert.ok(step2.html.includes('data-clock') && step2.html.includes(`data-dot="${stepTime}"`), 'the time is a dot on the clock');
      assert.match(step2.html, /data-h="9" data-m="0" data-half="am" data-label="9:00 ص"/, 'the clock knows the time and says it on a 12-hour dial');
    });
    await check('HTTP: a company with one department skips step 1', async () => {
      const res = await visitor.request(`/book/${bizB.slug}`);
      assert.equal(res.status, 302);
      assert.equal(res.location, `/book/${bizB.slug}/${depB.id}`);
    });
    await check('HTTP: a visitor who continues is sent to the phone login, keeping the day and time', async () => {
      const step2 = await visitor.request(`/book/${bizA.slug}/${depA1.id}?date=${stepDate}`);
      const res = await visitor.request(`/book/${bizA.slug}/${depA1.id}`, { method: 'POST', form: { _csrf: csrfOf(step2.html), slotId: String(stepTime), date: stepDate } });
      assert.equal(res.status, 302);
      const next = new URL(res.location, base).searchParams.get('next');
      assert.equal(next, `/book/${bizA.slug}/${depA1.id}?date=${stepDate}&slot=${stepTime}`);
      back = next;
    });
    let payPath;
    await check('HTTP: a wrong SMS code keeps the customer on the code page (not the home page)', async () => {
      const login = await visitor.request(`/login?next=${encodeURIComponent(back)}`);
      await visitor.request('/login', { method: 'POST', form: { _csrf: csrfOf(login.html), phone: phoneLocal, next: back } });
      const verifyPath = `/login/verify?next=${encodeURIComponent(back)}`;
      const verify = await visitor.request(verifyPath);
      const wrong = await visitor.request('/login/verify', { method: 'POST', form: { _csrf: csrfOf(verify.html), code: '000000', next: back }, referer: verifyPath });
      assert.equal(wrong.status, 302);
      assert.equal(wrong.location, verifyPath);
    });
    await check('HTTP: after the SMS code the chosen time is held at once and the customer lands on the pay step', async () => {
      const verify = await visitor.request(`/login/verify?next=${encodeURIComponent(back)}`);
      const inbox = await visitor.request('/dev/notifications');
      const code = inbox.html.match(new RegExp(`(\\d{6})[^]{0,400}?${phoneLocal.slice(-6)}|${phoneLocal.slice(-6)}[^]{0,400}?(\\d{6})`));
      const otp = code?.[1] ?? code?.[2] ?? inbox.html.match(/\b(\d{6})\b/)?.[1];
      const done = await visitor.request('/login/verify', { method: 'POST', form: { _csrf: csrfOf(verify.html), code: otp, next: back } });
      assert.equal(done.status, 302);
      assert.match(done.location ?? '', /^\/me\/appointments\/AP-[A-Z0-9]+\/pay$/);
      const [row] = await query('select slot_id, status from appointments where reference = ?', [done.location.split('/')[3]]);
      assert.equal(row.slot_id, stepTime, 'the time chosen before the login');
      assert.equal(row.status, 'held');
      payPath = done.location;
    });
    await check("HTTP: step 3 offers cash and Whish; Whish's page opens inside the pay page, and paying there sends the booking to the clinic", async () => {
      const pay = await visitor.request(payPath);
      assert.equal(pay.status, 200);
      assert.ok(pay.html.includes('x-data="countdown"'), 'hold countdown');
      assert.ok(pay.html.includes(`action="${payPath.replace(/\/pay$/, '/cash')}"`), 'cash choice');
      assert.ok(pay.html.includes('x-data="whishPay"'), 'the Whish panel');
      assert.ok(!pay.html.includes('transactionRef'), 'no transfer form any more');
      assert.match(pay.headers.get('content-security-policy'), /frame-src 'self'[^;]*whish\.money/, "Whish's page may be framed");
      const reference = payPath.split('/')[3];
      // Without JavaScript: the form posts and a hand-over page sends the browser to Whish.
      const go = await visitor.request(`${payPath}/whish`, { method: 'POST', form: { _csrf: csrfOf(pay.html) } });
      assert.equal(go.status, 200, 'a hand-over page, not a redirect (CSP form-action)');
      const whishUrl = go.html.match(/data-go-to="([^"]+)"/)?.[1];
      assert.ok(whishUrl, 'Whish page link');
      // With JavaScript: the same try comes back as JSON for the frame; the page shows it again on reload.
      const json = { accept: 'application/json', 'x-csrf-token': csrfOf(pay.html) };
      const started = await visitor.request(`${payPath}/whish`, { method: 'POST', headers: json });
      assert.equal(started.status, 200);
      const { url, pid } = JSON.parse(started.html);
      assert.equal(url, whishUrl, 'the open try, not a second one');
      assert.ok((await visitor.request(payPath)).html.includes(`data-open-pid="${pid}"`), 'reload shows the frame again');
      const asked = await visitor.request(`${payPath}/status?pid=${pid}`, { headers: { accept: 'application/json' } });
      assert.equal(JSON.parse(asked.html).status, 'pending');
      const page = await visitor.request(new URL(whishUrl).pathname);
      assert.equal(page.status, 200);
      assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self'/, 'shown in our frame');
      const paid = await visitor.request(new URL(whishUrl).pathname, { method: 'POST', form: { _csrf: csrfOf(page.html), outcome: 'success' } });
      assert.equal(paid.status, 303);
      const framed = new URL(paid.location);
      assert.equal(framed.pathname, '/pay/done', 'Whish sends the frame back to the site');
      const handOver = await browser(base).request(framed.pathname + framed.search); // no session
      assert.equal(handOver.status, 200, 'works without the session (a frame after a cross-site redirect)');
      assert.match(handOver.headers.get('content-security-policy'), /frame-ancestors 'self'/);
      const next = handOver.html.match(/data-top-go="([^"]+)"/)?.[1];
      assert.equal(next, `${payPath}/return?pid=${pid}`);
      // The page asks every few seconds; Whish's status API is asked at most once per 3 s.
      let answer = 'pending';
      for (let i = 0; i < 12 && answer === 'pending'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        answer = JSON.parse((await visitor.request(`${payPath}/status?pid=${pid}`, { headers: { accept: 'application/json' } })).html).status;
      }
      assert.equal(answer, 'success');
      const done = await visitor.request(next);
      assert.equal(done.status, 302);
      assert.equal(done.location, `/me/appointments/${reference}`);
      const [row] = await query('select status, payment_status, payment_method, customer_id from appointments where reference = ?', [reference]);
      assert.equal(row.customer_id, buyer.id);
      assert.equal(row.status, 'pending');
      assert.equal(row.payment_status, 'confirmed');
      assert.equal(row.payment_method, 'online');
      assert.equal((await visitor.request(payPath)).status, 302, 'the pay step closes once paid');
    });
    await check('HTTP: the Whish callback answers OK with the right token and 404 otherwise', async () => {
      const [p] = await query('select external_id from payments order by id desc limit 1');
      const id = p.external_id;
      assert.equal((await visitor.request(`/webhooks/payment/whish?ref=${id}&token=${payments.callbackToken(id)}`)).status, 200);
      assert.equal((await visitor.request(`/webhooks/payment/whish?ref=${id}&token=nope`)).status, 404);
    });
    await check('HTTP: old links move to the company page (301) and the take-a-number pages are gone (404)', async () => {
      const old = await visitor.request(`/b/${siteA.slug}`);
      assert.equal(old.status, 301);
      assert.equal(old.location, `/${bizA.slug}`);
      const nested = await visitor.request(`/${bizA.slug}/${siteA.slug}`);
      assert.equal(nested.status, 301);
      for (const path of ['/t/abc', '/display/abc', '/operator']) assert.equal((await visitor.request(path)).status, 404, path);
    });
    await check('HTTP: the search page finds a company by a department name, never by a private service', async () => {
      const byDepartment = await visitor.request(`/?q=${encodeURIComponent(depA2.name)}`);
      assert.ok(byDepartment.html.includes(bizA.name), 'company listed');
      assert.ok(!byDepartment.html.includes(bizB.name), 'a company without that department is not listed');
      const byService = await visitor.request(`/?q=${encodeURIComponent(serviceA1.name)}`);
      assert.ok(!byService.html.includes(bizA.name), 'private services are not searchable');
    });
    await check("HTTP: the clinic's new-booking badge endpoint is for owners only", async () => {
      const anon = await visitor.request('/owner/live');
      assert.notEqual(anon.status, 200, 'a patient cannot read it');
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // ─── 9. Services and prices ────────────────────────────────────────────────
  console.log('9. Prices, the commission, settlement and reports');
  await check('the patient pays the consultation price as is; the commission is fixed on the booking for the clinic', async () => {
    const booked = await appointments.hold(customers[17], depA1.id, { slotId: await slotAt(depA1, dayAt(24), 1) });
    assert.equal(cents(booked.servicePrice), 1000);
    assert.equal(cents(booked.amountDue), 1000, 'no fee on top');
    assert.equal(cents(booked.platformFee), cents(fee));
    assert.equal(booked.serviceName, null, 'a consultation, not a service');
    await departmentModel.update(depA1.id, { consultationPrice: '12.50' });
    try {
      const after = await appointmentModel.findById(booked.id);
      assert.equal(cents(after.amountDue), 1000, 'a later price change does not touch the booking');
    } finally {
      await departmentModel.update(depA1.id, { consultationPrice: '10.00' });
    }
  });
  await check("another company's owner cannot open or edit a service, nor sell in another company's department (404/400)", async () => {
    await rejectsWith(catalog.serviceForOwner(ownerB, serviceA1.id), 404);
    await rejectsWith(catalog.update(ownerB, serviceA1.id, { name: 'x', price: '1', departmentId: depA1.id }), 404);
    await rejectsWith(catalog.create(ownerB, { name: 'x', price: '1', departmentId: depA1.id }), 400);
  });
  await check('a free consultation skips payment and goes straight to the clinic', async () => {
    const free = await department(siteA, { name: `مجانية ${tag}`, consultationPrice: '0' });
    const booked = await appointments.hold(customers[18], free.id, { slotId: await slotAt(free, dayAt(25), 1) });
    assert.equal(booked.status, 'pending');
    assert.equal(booked.paymentStatus, 'not_required');
  });
  // The fixtures book on days 1..60 ahead: this period covers all of them.
  const settlementPeriod = { from: DateTime.now().setZone(TZ).minus({ days: 2 }).toISODate(), to: DateTime.now().setZone(TZ).plus({ days: 60 }).toISODate() };
  await check('settlement: online collected − the commission on every kept booking (cash too); only the admin sees it', async () => {
    const { rows } = await reports.settlementReport(admin, settlementPeriod);
    const row = rows.find((r) => r.business_id === bizA.id);
    assert.ok(row, 'company A is in the settlement');
    const [expected] = await query(
      `select count(*) as n,
              sum(case when payment_method = 'online' and payment_status = 'confirmed' then amount_due else 0 end) as online,
              sum(payment_method = 'cash') as cash
       from appointments where business_id = ? and status in ('confirmed', 'completed', 'no_show') and local_date between ? and ?`,
      [bizA.id, settlementPeriod.from, settlementPeriod.to],
    );
    assert.equal(row.count, Number(expected.n));
    assert.ok(Number(expected.cash) >= 1, 'a cash booking is part of it');
    assert.equal(row.cash_count, Number(expected.cash));
    assert.equal(cents(row.online_total), cents(expected.online));
    assert.equal(cents(row.commission), cents(fee) * Number(expected.n), 'every kept booking owes the commission');
    assert.equal(cents(row.net), cents(row.online_total) - cents(row.commission));
    await rejectsWith(reports.settlementReport(ownerA, settlementPeriod), 403);
  });
  await check("the owner's report counts the work done per department and the income after commission", async () => {
    const today = DateTime.now().setZone(TZ);
    const report = await reports.ownerReport(ownerA, { from: today.minus({ days: 2 }).toISODate(), to: today.plus({ days: 60 }).toISODate() });
    const [expected] = await query("select count(*) as n from appointments where business_id = ? and status = 'completed'", [bizA.id]);
    assert.equal(report.totals.completed, Number(expected.n));
    const [depDone] = await query("select count(*) as n from appointments where department_id = ? and status = 'completed' and offer_id is null", [depA1.id]);
    const row = report.appointments.find((r) => r.department_id === depA1.id);
    assert.equal(row?.consultations_done ?? 0, Number(depDone.n));
    for (const r of report.fees) assert.equal(cents(r.share), cents(r.online) + cents(r.cash) - cents(r.commission));
    assert.ok(report.daily.length > 0);
    // Another company asking for A's department gets its own (empty) numbers, never A's.
    const leak = await reports.ownerReport(ownerB, { departmentId: depA1.id, from: today.minus({ days: 2 }).toISODate(), to: today.plus({ days: 30 }).toISODate() });
    assert.equal(leak.totals.appointments, 0);
  });

  // ─── 10. Search ranking ────────────────────────────────────────────────────
  console.log('10. Search ranking');
  await check('company stats count paid bookings and ratings', async () => {
    const [done] = await query("select reference, customer_id from appointments where business_id = ? and status = 'completed' limit 1", [bizA.id]);
    const reviewer = customers.find((c) => c.id === done.customer_id);
    await reviews.create(reviewer, done.reference, { rating: 4, comment: 'جيد' });
    await businessModel.refreshStats(bizA.id);
    const b = await businessModel.findById(bizA.id);
    const [expected] = await query("select count(*) as n from appointments where business_id = ? and status in ('confirmed','completed','no_show')", [bizA.id]);
    assert.equal(b.bookingsCount, Number(expected.n));
    assert.equal(b.ratingCount, 1);
    assert.equal(Number(b.ratingAvg), 4);
  });

  // Three companies with a shared word, known stats and places: Beirut, Tripoli, no pin.
  const word = `ترتيب${tag}`;
  const ranked = {};
  for (const [key, stats, pin] of [
    ['busy', { bookingsCount: 50, ratingAvg: '5.00', ratingCount: 2 }, { latitude: '33.896600', longitude: '35.482300' }],
    ['loved', { bookingsCount: 10, ratingAvg: '4.60', ratingCount: 80 }, { latitude: '34.436700', longitude: '35.836200' }],
    ['fresh', { bookingsCount: 30, ratingAvg: null, ratingCount: 0 }, {}],
  ]) {
    ranked[key] = await business(`${word} ${key}`, stats);
    await site(ranked[key], pin);
  }
  const hidden = await business(`${word} hidden`, { live: false, bookingsCount: 999 });
  await site(hidden);
  const order = async (opts) => (await businessModel.searchPublic({ q: word, ...opts })).map((r) => r.id);

  await check('"most booked" puts the busiest company first', async () => {
    assert.deepEqual(await order({ sort: 'popular' }), [ranked.busy.id, ranked.fresh.id, ranked.loved.id]);
  });
  await check('"top rated" weighs the number of reviews; unrated companies come last', async () => {
    // 80 reviews at 4.6 beat 2 reviews at 5.0 (Bayesian average), and "no reviews yet" is last.
    assert.deepEqual(await order({ sort: 'rating' }), [ranked.loved.id, ranked.busy.id, ranked.fresh.id]);
  });
  await check('"nearest" sorts by distance from the visitor; companies without a pin come last', async () => {
    const fromTripoli = await order({ sort: 'near', near: { lat: 34.4, lng: 35.84 } });
    assert.deepEqual(fromTripoli, [ranked.loved.id, ranked.busy.id, ranked.fresh.id]);
  });
  await check('the city filter and the saved clinics (hearts) narrow the search', async () => {
    await pool.query('update branches set city = ? where business_id = ?', [`طرابلس${tag}`, ranked.loved.id]);
    assert.deepEqual(await order({ sort: 'popular', city: `طرابلس${tag}` }), [ranked.loved.id]);
    assert.ok((await businessModel.liveCities()).some((c) => c.city === `طرابلس${tag}` && c.count === 1), 'the city is offered with its count');
    assert.deepEqual(await order({ sort: 'popular', ids: [ranked.fresh.id, ranked.busy.id] }), [ranked.busy.id, ranked.fresh.id]);
    assert.deepEqual(await order({ sort: 'popular', ids: [] }), [], 'no saved clinic, no result');
  });
  await check("a result card's first free time skips full, closed and too-soon times", async () => {
    const [br] = await query('select id from branches where business_id = ?', [ranked.fresh.id]);
    const dep = await department({ id: br.id, businessId: ranked.fresh.id });
    const soon = await slotAt(dep, new Date(Date.now() + 10 * 60_000));
    await pool.query('update branches set min_notice_minutes = 60 where id = ?', [br.id]);
    const closed = await slotAt(dep, dayAt(2, 9));
    await pool.query('update appointment_slots set is_open = false where id = ?', [closed]);
    const full = await slotAt(dep, dayAt(2, 10));
    await pool.query('update appointment_slots set reserved_count = capacity where id = ?', [full]);
    await slotAt(dep, dayAt(2, 11, 30));
    const next = (await businessModel.nextFreeSlots([ranked.fresh.id]))[ranked.fresh.id];
    assert.ok(soon, 'the too-soon time exists');
    assert.equal(next.localTime, '11:30');
    assert.equal(next.localDate, DateTime.fromJSDate(dayAt(2)).setZone(TZ).toISODate());
  });
  await check('an unapproved or suspended company never shows in search', async () => {
    assert.ok(!(await order({ sort: 'popular' })).includes(hidden.id), 'not approved yet');
    await businessModel.update(ranked.busy.id, { isActive: false });
    assert.ok(!(await order({ sort: 'popular' })).includes(ranked.busy.id), 'suspended');
  });

  // ─── 11. The one reminder, 15 minutes before ───────────────────────────────
  console.log(`11. Reminder ${env.REMINDER_MINUTES_BEFORE} minutes before`);
  await check('a confirmed appointment gets one reminder inside the window, never twice', async () => {
    const inWindow = await bookPaid(customers[19], depA1, await slotAt(depA1, dayAt(26), 1));
    const later = await bookPaid(customers[20], depA1, await slotAt(depA1, dayAt(27), 1));
    const minutes = (m) => new Date(Date.now() + m * 60_000);
    await appointmentModel.update(inWindow.id, { startsAt: minutes(env.REMINDER_MINUTES_BEFORE - 5), confirmedAt: minutes(-120) });
    await appointmentModel.update(later.id, { startsAt: minutes(env.REMINDER_MINUTES_BEFORE + 25), confirmedAt: minutes(-120) });
    const due = (await appointmentModel.dueReminders(env.REMINDER_MINUTES_BEFORE, 1000)).map((r) => r.id);
    assert.ok(due.includes(inWindow.id), 'due inside the window');
    assert.ok(!due.includes(later.id), 'not due before the window');
    await Promise.all([appointments.sendReminder(inWindow.id), appointments.sendReminder(inWindow.id), appointments.sendReminder(inWindow.id)]);
    const rows = await query("select count(*) as n from notifications where kind = 'reminder' and appointment_id = ?", [inWindow.id]);
    assert.equal(Number(rows[0].n), 1);
  });
  // ─── 12. The Whish Pay adapter ─────────────────────────────────────────────
  console.log('12. The Whish Pay adapter');
  await check('Whish requests carry the credentials as headers and the payment fields; answers map to success/failed/pending', async () => {
    const realFetch = globalThis.fetch;
    const saved = { channel: env.WHISH_CHANNEL, secret: env.WHISH_SECRET };
    const sent = [];
    const answers = [
      { status: true, code: null, dialog: null, data: { collectUrl: 'https://whish.example/pay/1' } },
      { status: true, data: { collectStatus: 'success', payerPhoneNumber: 96170000000 } },
      { status: true, data: { collectStatus: 'FAILED' } },
      { status: true, data: { collectStatus: 'something-new' } },
      { status: false, code: 'sales.exceeded_daily_limit', dialog: { title: 'x', message: 'limit' } },
    ];
    env.WHISH_CHANNEL = 'test-channel';
    env.WHISH_SECRET = 'test-secret';
    globalThis.fetch = async (url, init) => {
      sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify(answers.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const created = await whishPaymentProvider.createPayment({ externalId: 123, amount: '25.00', currency: 'USD', invoice: 'Dawri AP-1', successCallbackUrl: 'https://s/cb', failureCallbackUrl: 'https://s/cbf', successRedirectUrl: 'https://s/r', failureRedirectUrl: 'https://s/rf' });
      assert.equal(created.url, 'https://whish.example/pay/1');
      assert.ok(sent[0].url.endsWith('/payment/whish'));
      assert.equal(sent[0].headers.channel, 'test-channel');
      assert.equal(sent[0].headers.secret, 'test-secret');
      assert.ok(sent[0].headers.websiteUrl);
      assert.deepEqual(Object.keys(sent[0].body).sort(), ['amount', 'currency', 'externalId', 'failureCallbackUrl', 'failureRedirectUrl', 'invoice', 'successCallbackUrl', 'successRedirectUrl']);
      assert.equal(sent[0].body.amount, 25);
      const ok = await whishPaymentProvider.paymentStatus({ externalId: 123, currency: 'USD' });
      assert.ok(sent[1].url.endsWith('/payment/collect/status'));
      assert.deepEqual(sent[1].body, { currency: 'USD', externalId: 123 });
      assert.equal(ok.status, 'success');
      assert.equal(ok.payerPhone, '96170000000');
      assert.equal((await whishPaymentProvider.paymentStatus({ externalId: 123, currency: 'USD' })).status, 'failed');
      assert.equal((await whishPaymentProvider.paymentStatus({ externalId: 123, currency: 'USD' })).status, 'pending', 'unknown answers never pay');
      await assert.rejects(whishPaymentProvider.paymentStatus({ externalId: 123, currency: 'USD' }), /limit/);
    } finally {
      globalThis.fetch = realFetch;
      env.WHISH_CHANNEL = saved.channel;
      env.WHISH_SECRET = saved.secret;
    }
  });
  await check('without credentials the Whish adapter refuses to call out', async () => {
    const saved = env.WHISH_CHANNEL;
    env.WHISH_CHANNEL = '';
    try {
      assert.equal(whishPaymentProvider.configured(), false);
      await assert.rejects(whishPaymentProvider.paymentStatus({ externalId: 1, currency: 'USD' }), /not configured/);
    } finally {
      env.WHISH_CHANNEL = saved;
    }
  });

  // ─── 13. Procedures after the visit ────────────────────────────────────────
  console.log('13. Services picked by the doctor');
  const procedure = await service(depA1, { name: `خدمة خاصة ${tag}`, price: '200.00' });
  await check('a service never shows to customers: not searchable', async () => {
    const found = await businessModel.searchPublic({ q: procedure.name });
    assert.ok(!found.some((r) => r.id === bizA.id), 'search does not match a service name');
  });
  const visitHeld = await appointments.hold(customers[29], depA1.id, { slotId: await slotAt(depA1, dayAt(32), 1) });
  await appointments.chooseCash(customers[29], visitHeld.reference);
  const visit = await appointmentModel.findById(visitHeld.id);
  let offer;
  await check('the doctor picks a service once the consultation is accepted, and only that company (400/404)', async () => {
    await rejectsWith(offers.propose(ownerA, visit.id, { serviceId: procedure.id }), 400);
    await appointments.acceptByClinic(ownerA, visit.id);
    await rejectsWith(offers.propose(ownerB, visit.id, { serviceId: procedure.id }), 404);
    offer = await offers.propose(ownerA, visit.id, { serviceId: procedure.id, details: 'جلستان' });
    assert.equal(offer.status, 'proposed');
    assert.equal(cents(offer.price), 20000);
    await rejectsWith(offers.propose(ownerA, visit.id, { name: 'أخرى', price: '5.00' }), 409);
  });
  await check('only the patient sees the offer; another customer gets 404', async () => {
    const view = await offers.customerView(customers[29], offer.id);
    assert.equal(view.canBook, true);
    await rejectsWith(offers.customerView(customers[30], offer.id), 404);
    await rejectsWith(offers.book(customers[30], offer.id, { slotId: await slotAt(depA1, dayAt(33), 1) }), 404);
  });
  await check('booking the offer holds a time at the price fixed in the offer; two taps book it once', async () => {
    await serviceModel.update(procedure.id, { price: '999.00' }); // a later price change is ignored
    const s1 = await slotAt(depA1, dayAt(34, 9), 1);
    const s2 = await slotAt(depA1, dayAt(35, 9), 1);
    const results = await Promise.allSettled([
      offers.book(customers[29], offer.id, { slotId: s1 }),
      offers.book(customers[29], offer.id, { slotId: s2 }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    assert.equal(ok.length, 1, 'one booking per offer');
    const booking = ok[0].value;
    assert.equal(booking.offerId, offer.id);
    assert.equal(cents(booking.servicePrice), 20000);
    assert.equal(cents(booking.amountDue), 20000, 'the patient pays the price as is');
    assert.equal(cents(booking.platformFee), cents(offer.platformFee), 'the commission fixed with the offer');
    assert.equal((await offers.customerView(customers[29], offer.id)).offer.status, 'accepted');
    await rejectsWith(offers.withdraw(ownerA, offer.id), 409);
    await rejectsWith(offers.decline(customers[29], offer.id), 409);
    // The hold runs out: the offer can be booked again.
    await appointmentModel.update(booking.id, { holdExpiresAt: new Date(Date.now() - 1000) });
    assert.equal(await appointments.expireHold(booking.id), true);
    assert.equal((await offers.customerView(customers[29], offer.id)).canBook, true);
  });
  await check('a service booked with cash is confirmed at once (the doctor asked for it)', async () => {
    const booking = await offers.book(customers[29], offer.id, { slotId: await slotAt(depA1, dayAt(50), 1) });
    const cash = await appointments.chooseCash(customers[29], booking.reference);
    assert.equal(cash.status, 'confirmed');
    assert.equal(cash.paymentStatus, 'at_clinic');
    await appointments.cancelByStaff(ownerA, booking.id, 'تجربة');
  });
  await check('declining closes the offer; the doctor can then set another one', async () => {
    await offers.decline(customers[29], offer.id, 'لاحقاً');
    await rejectsWith(offers.book(customers[29], offer.id, { slotId: await slotAt(depA1, dayAt(36), 1) }), 400);
    const next = await offers.propose(ownerA, visit.id, { name: `بديلة ${tag}`, price: '50' });
    await offers.withdraw(ownerA, next.id);
    assert.equal((await offers.customerView(customers[29], next.id)).canBook, false);
  });

  // ─── 14. Cancel / move requests and refunds ────────────────────────────────
  console.log('14. Cancel / move requests and refunds');
  await check('an unpaid or not-yet-accepted booking is cancelled at once; a Whish payment that lands afterwards is due back', async () => {
    const held = await appointments.hold(customers[31], depA1.id, { slotId: await slotAt(depA1, dayAt(37), 1) });
    assert.equal((await appointments.cancelByCustomer(customers[31], held.reference)).status, 'cancelled');
    const cash = await appointments.hold(customers[31], depA2.id, { slotId: await slotAt(depA2, dayAt(37), 1) });
    await appointments.chooseCash(customers[31], cash.reference);
    assert.equal((await appointments.cancelByCustomer(customers[31], cash.reference)).status, 'cancelled', 'pending cash booking');
    const paying = await appointments.hold(customers[32], depA1.id, { slotId: await slotAt(depA1, dayAt(37, 11), 1) });
    const externalId = (await payments.startOnlinePayment(customers[32], paying.reference)).url.split('/').pop();
    assert.equal((await appointments.cancelByCustomer(customers[32], paying.reference)).status, 'cancelled');
    mockWhish.settle(externalId, 'success');
    await payments.verify(await paymentModel.findByExternalId(externalId));
    assert.equal((await appointmentModel.findById(paying.id)).paymentStatus, 'refund_due');
  });
  let refundCase;
  await check('a paid booking is cancelled only when the company approves; the whole amount becomes due back', async () => {
    const slot = await slotAt(depA1, dayAt(38), 1);
    refundCase = await bookPaid(customers[33], depA1, slot);
    await rejectsWith(appointments.cancelByCustomer(customers[33], refundCase.reference), 400);
    const req = await changeRequests.request(customers[33], refundCase.reference, { type: 'cancel', reason: 'سفر' });
    await rejectsWith(changeRequests.request(customers[33], refundCase.reference, { type: 'cancel' }), 409);
    assert.equal((await appointmentModel.findById(refundCase.id)).status, 'confirmed', 'still booked while pending');
    await rejectsWith(changeRequests.approve(ownerB, req.id), 404);
    const done = await changeRequests.approve(ownerA, req.id);
    assert.equal(done.status, 'cancelled');
    assert.equal(done.paymentStatus, 'refund_due');
    assert.equal((await slotModel.findById(slot)).reservedCount, 0);
    await rejectsWith(changeRequests.approve(ownerA, req.id), 409);
  });
  await check('a refund leaves the settlement; only the admin records it', async () => {
    const [expected] = await query(
      "select count(*) as n from appointments where business_id = ? and status in ('confirmed', 'completed', 'no_show') and local_date between ? and ?",
      [bizA.id, settlementPeriod.from, settlementPeriod.to],
    );
    const row = (await reports.settlementReport(admin, settlementPeriod)).rows.find((r) => r.business_id === bizA.id);
    assert.equal(Number(row.count), Number(expected.n), 'the cancelled (refund_due) booking is not counted');
    await rejectsWith(payments.markRefunded(ownerA, refundCase.id, 'WH-BACK-1'), 403);
    const refunded = await payments.markRefunded(admin, refundCase.id, `WH-BACK-${tag}`);
    assert.equal(refunded.paymentStatus, 'refunded');
    await rejectsWith(payments.markRefunded(admin, refundCase.id, 'WH-BACK-2'), 409);
  });
  await check('a rejected or withdrawn move request gives its held time back', async () => {
    const booked = await bookPaid(customers[34], depA1, await slotAt(depA1, dayAt(39), 1));
    const target = await slotAt(depA1, dayAt(40), 1);
    const first = await changeRequests.request(customers[34], booked.reference, { type: 'reschedule', slotId: target });
    await changeRequests.reject(ownerA, first.id, 'الوقت غير مناسب');
    assert.equal((await slotModel.findById(target)).reservedCount, 0);
    const second = await changeRequests.request(customers[34], booked.reference, { type: 'reschedule', slotId: target });
    await changeRequests.withdraw(customers[34], booked.reference, second.id);
    assert.equal((await slotModel.findById(target)).reservedCount, 0);
    assert.equal((await appointmentModel.findById(booked.id)).status, 'confirmed');
  });
  await check('two customers asking to move to the same last place: one gets it (409 for the other)', async () => {
    const a = await bookPaid(customers[35], depA1, await slotAt(depA1, dayAt(41), 1));
    const b = await bookPaid(customers[36], depA1, await slotAt(depA1, dayAt(41, 11), 1));
    const target = await slotAt(depA1, dayAt(42), 1);
    const results = await Promise.allSettled([
      changeRequests.request(customers[35], a.reference, { type: 'reschedule', slotId: target }),
      changeRequests.request(customers[36], b.reference, { type: 'reschedule', slotId: target }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
    assert.equal((await slotModel.findById(target)).reservedCount, 1);
  });
  await check('a request not decided before the start expires and frees its time; the company cancelling closes it too', async () => {
    const booked = await bookPaid(customers[37], depA1, await slotAt(depA1, dayAt(43), 1));
    const target = await slotAt(depA1, dayAt(44), 1);
    const req = await changeRequests.request(customers[37], booked.reference, { type: 'reschedule', slotId: target });
    await appointmentModel.update(booked.id, { startsAt: new Date(Date.now() - 60_000) });
    await changeRequests.expireStale();
    const [row] = await query('select status from change_requests where id = ?', [req.id]);
    assert.equal(row.status, 'expired');
    assert.equal((await slotModel.findById(target)).reservedCount, 0);

    const other = await bookPaid(customers[38], depA1, await slotAt(depA1, dayAt(45), 1));
    const target2 = await slotAt(depA1, dayAt(46), 1);
    const req2 = await changeRequests.request(customers[38], other.reference, { type: 'reschedule', slotId: target2 });
    const cancelled = await appointments.cancelByStaff(ownerA, other.id, 'إغلاق');
    assert.equal(cancelled.paymentStatus, 'refund_due', 'the company cancelling a paid booking owes it back');
    const [row2] = await query('select status from change_requests where id = ?', [req2.id]);
    assert.equal(row2.status, 'expired');
    assert.equal((await slotModel.findById(target2)).reservedCount, 0);
  });

  // ─── 16. The patient's notifications (tab bar) ─────────────────────────────
  console.log("16. The patient's notifications");
  await check('the inbox lists only their own messages, never login codes, and one copy of a push that fell back to SMS', async () => {
    const me = await user('customer', { phone: `+9617${String(Date.now()).slice(-7)}` });
    const other = customers[0];
    const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000);
    await notificationModel.create({ channel: 'sms', kind: 'otp', userId: me.id, toPhone: me.phone, body: 'code ******', createdAt: at(30) });
    await notificationModel.create({ channel: 'push', kind: 'reminder', userId: me.id, title: 'تذكير', body: 'موعدك بعد 15 دقيقة', createdAt: at(20) });
    await notificationModel.create({ channel: 'sms', kind: 'reminder', userId: me.id, toPhone: me.phone, body: `موعدك بعد 15 دقيقة ${env.APP_URL}/me`, createdAt: at(19) });
    await notificationModel.create({ channel: 'sms', kind: 'appointment_confirmed', userId: me.id, toPhone: me.phone, body: `تم تأكيد موعدك ${env.APP_URL}/me/offers/1`, createdAt: at(5) });
    await notificationModel.create({ channel: 'sms', kind: 'appointment_confirmed', userId: other.id, toPhone: other.phone, body: 'لغيرك', createdAt: at(5) });
    const fresh = await userModel.findById(me.id);
    const items = await inbox.list(fresh);
    assert.deepEqual(items.map((i) => i.kind), ['appointment_confirmed', 'reminder']);
    assert.equal(items[0].text, 'تم تأكيد موعدك', 'the link is the item, not text');
    assert.equal(items[0].href, '/me/offers/1', 'links stay on this site');
    assert.equal(await inbox.unreadCount(fresh), 2);
    await inbox.markSeen(fresh);
    assert.equal(await inbox.unreadCount(await userModel.findById(me.id)), 0, 'opening the inbox clears the count');
  });

  // ─── 15. Translations ──────────────────────────────────────────────────────
  console.log('15. Translations');
  await check('English has every Arabic key (and no extra ones)', async () => {
    const keys = (tree, prefix = '') => Object.entries(tree).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
    const arKeys = new Set(keys(ar));
    const enKeys = new Set(keys(en));
    const missing = [...arKeys].filter((k) => !enKeys.has(k));
    const extra = [...enKeys].filter((k) => !arKeys.has(k));
    assert.deepEqual({ missing: missing.slice(0, 20), extra: extra.slice(0, 20) }, { missing: [], extra: [] });
  });
} finally {
  // Let notifications sent after commit finish before deleting fixtures.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await cleanup();
}

console.log(`\n${failed ? '❌' : '✅'} ${passed} passed, ${failed} failed\n`);
await pool.end();
process.exit(failed ? 1 : 0);
