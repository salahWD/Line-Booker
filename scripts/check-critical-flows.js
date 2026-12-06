// Checks the critical workflows against the real database (run: `npm run check`).
// It creates its own isolated companies/users, runs the checks through the same services
// the HTTP routes use, then deletes everything it created. Demo data is not touched.
//
//   1. Company isolation
//   2. Simultaneous bookings (no overbooking) + slot release on expiry / rejection
//   3. Live-line transitions (ordering policy, invalid moves, concurrent "call next",
//      check-in without duplicate tickets, "approaching" alert sent once)
//   4. Note privacy
//   5. Payment confirmation permissions
//   6. Plans (company sign-up → plan request → admin approval), one place per company,
//      and the line/booking interplay (booked times first, the walk-in line blocks slots)
//   7. Guests: anyone takes a number (known by a device key); only that device or the
//      account it moved to may change the ticket; login-only lines; booking needs an account.
//      Includes a real HTTP run (cookies, CSRF) against the app on a random local port.
//   8. Services and prices: price snapshot + platform fee, owner isolation, settlement split
//   9. Search ranking: stats, most booked, top rated (Bayesian), nearest, live companies only
//  10. The one reminder, 15 minutes before an appointment
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import { pool } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import * as userModel from '../src/models/user.model.js';
import * as businessModel from '../src/models/business.model.js';
import * as branchModel from '../src/models/branch.model.js';
import * as lineModel from '../src/models/line.model.js';
import * as slotModel from '../src/models/slot.model.js';
import * as serviceModel from '../src/models/service.model.js';
import * as appointmentModel from '../src/models/appointment.model.js';
import * as access from '../src/services/access.service.js';
import * as appointments from '../src/services/appointment.service.js';
import * as payments from '../src/services/payment.service.js';
import * as lineService from '../src/services/line.service.js';
import * as alerts from '../src/services/alert.service.js';
import * as notes from '../src/services/note.service.js';
import * as planModel from '../src/models/plan.model.js';
import * as planService from '../src/services/plan.service.js';
import * as businessService from '../src/services/business.service.js';
import * as siteService from '../src/services/site.service.js';
import * as catalog from '../src/services/catalog.service.js';
import * as settings from '../src/services/settings.service.js';
import * as reports from '../src/services/report.service.js';
import * as reviews from '../src/services/review.service.js';
import * as availability from '../src/services/availability.service.js';
import { lineTimeline } from '../src/services/timeline.service.js';
import { registerBusiness } from '../src/validators/customer.validators.js';
import { orderQueue, orderedWaiting } from '../src/services/queueOrder.service.js';
import { randomToken } from '../src/utils/codes.js';
import * as ticketModel from '../src/models/ticket.model.js';
import * as notificationService from '../src/services/notification.service.js';
import { deviceHashOf } from '../src/middleware/device.js';
import { app } from '../src/app.js';

const TZ = 'Asia/Beirut';
const tag = Date.now().toString(36);
const created = { businesses: [], users: [], plans: [], devices: [], sessions: [] };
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

// Hidden plan (inactive, so it never shows on the plans page) that makes fixture companies live.
let fixturePlan = null;
async function plan(fields = {}) {
  const p = await planModel.create({ name: `check-${tag}`, price: '0', currency: 'USD', durationDays: null, isActive: false, ...fields });
  created.plans.push(p.id);
  return p;
}

async function business(name, { live = true, ...fields } = {}) {
  fixturePlan ??= await plan();
  const planFields = live ? { planId: fixturePlan.id, planStartedAt: new Date() } : {};
  const b = await businessModel.create({ name: `${name} ${tag}`, slug: `check-${tag}-${created.businesses.length}`, ...planFields, ...fields });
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
    displayToken: randomToken(),
    minNoticeMinutes: 0,
    ...fields,
  });
}

async function line(br, fields = {}) {
  return lineModel.create({
    businessId: br.businessId,
    branchId: br.id,
    name: `دور ${tag}`,
    codePrefix: 'Q',
    avgMinutesPerCustomer: 10,
    displayToken: randomToken(),
    ...fields,
  });
}

async function service(ln, fields = {}) {
  return serviceModel.create({ businessId: ln.businessId, branchId: ln.branchId, lineId: ln.id, name: `خدمة ${tag}`, price: '10.00', ...fields });
}

async function slotAt(ln, startsAt, capacity = 1) {
  const dt = DateTime.fromJSDate(startsAt).setZone(TZ);
  await slotModel.insertMany([
    {
      businessId: ln.businessId,
      branchId: ln.branchId,
      lineId: ln.id,
      startsAt,
      localDate: dt.toISODate(),
      localTime: dt.toFormat('HH:mm'),
      durationMinutes: 20,
      capacity,
    },
  ]);
  const [rows] = await pool.query('select id from appointment_slots where line_id = ? and starts_at = ?', [ln.id, startsAt]);
  return rows[0].id;
}

/** Runs a query and returns its rows. */
const query = async (text, params) => (await pool.query(text, params))[0];

// Each check books on its own day (a customer may hold only one active appointment per line per day).
const dayAt = (daysAhead, hh = 10) => DateTime.now().setZone(TZ).plus({ days: daysAhead }).set({ hour: hh, minute: 0, second: 0, millisecond: 0 }).toJSDate();

async function cleanup() {
  // :biz = business ids, :users = user ids (0 keeps "in (…)" valid when a list is empty).
  const biz = created.businesses.length ? created.businesses : [0];
  const users = created.users.length ? created.users : [0];
  const q = (text) => pool.query(text.replaceAll(':biz', pool.escape(biz)).replaceAll(':users', pool.escape(users)));
  await q(`delete from notifications where user_id in (:users)
           or ticket_id in (select id from queue_tickets where business_id in (:biz))
           or appointment_id in (select id from appointments where business_id in (:biz))`);
  await q('delete from notes where business_id in (:biz) or author_id in (:users)');
  await q('delete from reviews where business_id in (:biz)');
  await q('delete from payment_submissions where appointment_id in (select id from appointments where business_id in (:biz))');
  await q('delete from queue_tickets where business_id in (:biz)');
  await q('delete from appointments where business_id in (:biz)');
  await q('delete from appointment_slots where business_id in (:biz)');
  await q('delete from services where business_id in (:biz)');
  await q('delete from line_locks where line_id in (select id from `lines` where business_id in (:biz))');
  await q('delete from `lines` where business_id in (:biz)');
  await q('delete from operator_branches where user_id in (:users)');
  await q('delete from push_tokens where user_id in (:users)');
  if (created.devices.length) {
    await pool.query('delete from notifications where device_hash in (?)', [created.devices]);
    await pool.query('delete from push_tokens where device_hash in (?)', [created.devices]);
  }
  if (created.sessions.length) await pool.query('delete from sessions where sid in (?)', [created.sessions]);
  await q('delete from audit_logs where business_id in (:biz) or actor_user_id in (:users)');
  await q('delete from branch_hours where branch_id in (select id from branches where business_id in (:biz))');
  await q('delete from branches where business_id in (:biz)');
  await q('delete from otp_codes where phone in (select phone from users where id in (:users))');
  await q('delete from plan_requests where business_id in (:biz)');
  await q('delete from users where id in (:users)');
  await q('delete from businesses where id in (:biz)');
  if (created.plans.length) await pool.query('delete from plans where id in (?)', [created.plans]);
}

/** A guest device, as the services see it (the SHA-256 of a random key). */
function newDevice() {
  const hash = deviceHashOf(randomToken());
  created.devices.push(hash);
  return hash;
}

/** A tiny browser for the HTTP checks: keeps cookies, never follows redirects unless asked. */
function browser(base) {
  const cookies = new Map();
  return {
    cookies,
    async request(path, { method = 'GET', form, json, csrf, follow = false } = {}) {
      const headers = { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
      let body;
      if (form) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(form);
      }
      if (json) {
        headers['content-type'] = 'application/json';
        headers.accept = 'application/json';
        body = JSON.stringify(json);
      }
      if (csrf) headers['x-csrf-token'] = csrf;
      const res = await fetch(base + path, { method, headers, body, redirect: follow ? 'follow' : 'manual' });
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
      return { status: res.status, location: res.headers.get('location'), html: await res.text() };
    },
  };
}

const csrfOf = (html) => html.match(/name="csrf-token" content="([^"]+)"/)?.[1];

// ─── Setup ───────────────────────────────────────────────────────────────────

/** Two companies (A, B) with one place each; A has a paid line and a live line, staff and customers. */
async function createFixtures() {
  const admin = await user('platform_admin');
  const bizA = await business('مؤسسة الفحص أ');
  const bizB = await business('مؤسسة الفحص ب');
  const ownerA = await user('business_owner', { businessId: bizA.id });
  const ownerB = await user('business_owner', { businessId: bizB.id });
  const siteA = await site(bizA);
  const siteB = await site(bizB);

  // A1: bookings of a $10 service. A2: the live-line checks (its service costs only the platform fee).
  const lineA1 = await line(siteA, { codePrefix: 'P' });
  // Short service time: the walk-ins of the check-in tests finish before today's 20-minute-ahead slot.
  const lineA2 = await line(siteA, { codePrefix: 'Q', queuePolicy: 'interleave', interleaveRatio: 2, countersCount: 2, avgMinutesPerCustomer: 2 });
  const lineB = await line(siteB);
  const serviceA1 = await service(lineA1, { price: '10.00' });
  const serviceA2 = await service(lineA2, { price: '0' });

  const operatorA = await user('branch_operator', { businessId: bizA.id });
  const operatorQ1 = await user('branch_operator', { businessId: bizA.id });
  const operatorQ2 = await user('branch_operator', { businessId: bizA.id });
  for (const op of [operatorA, operatorQ1, operatorQ2]) await userModel.setOperatorBranches(op.id, [siteA.id]);
  const operatorB = await user('branch_operator', { businessId: bizB.id });
  await userModel.setOperatorBranches(operatorB.id, [siteB.id]);

  const customers = [];
  for (let i = 0; i < 24; i += 1) customers.push(await user('customer', { name: `زبون ${i + 1}` }));

  return { admin, bizA, bizB, ownerA, ownerB, siteA, siteB, lineA1, lineA2, lineB, serviceA1, serviceA2, operatorA, operatorQ1, operatorQ2, operatorB, customers };
}

console.log(`\nCritical workflow checks (fixtures tagged "${tag}")\n`);

try {
  const fx = await createFixtures();
  const { admin, bizA, ownerA, ownerB, siteA, siteB, lineA1, lineA2, serviceA1, serviceA2, operatorA, operatorQ1, operatorQ2, operatorB, customers } = fx;
  const fee = await settings.platformFee();

  /** Books a time and pays: the customer sends the transfer, the platform admin confirms it. */
  async function bookPaid(customer, svc, slotId) {
    const held = await appointments.hold(customer, svc.id, { slotId });
    if (held.status === 'confirmed') return held; // the admin set the platform fee to 0
    const sent = await payments.submitTransfer(customer, held.reference, { transactionRef: `WH-${randomToken(6)}` });
    await payments.confirmPayment(admin, sent.id);
    return appointmentModel.findById(held.id);
  }

  // ─── 1. Isolation ──────────────────────────────────────────────────────────
  console.log('1. Company isolation');
  const sampleSlot = await slotAt(lineA1, dayAt(5));
  const sample = await appointments.hold(customers[0], serviceA1.id, { slotId: sampleSlot });

  await check("another company's owner cannot load the place (404)", () => rejectsWith(access.getBranchForStaff(ownerB, siteA.id), 404));
  await check("another company's owner cannot open the line console (404)", () => rejectsWith(lineService.operatorView(ownerB, lineA1.id), 404));
  await check("another company's owner cannot call tickets (404)", () => rejectsWith(lineService.callNext(ownerB, lineA1.id), 404));
  await check("another company's owner cannot view the appointment (404)", () => rejectsWith(appointments.staffView(ownerB, sample.id), 404));
  await check("another company's owner cannot add notes (404)", () => rejectsWith(notes.addStaffNote(ownerB, { appointmentId: sample.id }, 'internal', 'x'), 404));
  await check("another company's operator cannot open the line (404)", () => rejectsWith(lineService.operatorView(operatorB, lineA1.id), 404));
  await check('an operator can open the lines of their own company', async () => {
    const view = await lineService.operatorView(operatorA, lineA1.id);
    assert.equal(view.line.id, lineA1.id);
  });
  await check("an owner reaches only their company's one place", async () => {
    assert.deepEqual(await access.accessibleBranchIds(ownerA), [siteA.id]);
    assert.deepEqual(await access.accessibleBranchIds(ownerB), [siteB.id]);
  });
  await check('customer cannot view another customer\'s appointment (404)', () => rejectsWith(appointments.customerView(customers[1], sample.reference), 404));

  // ─── 2. Simultaneous bookings ──────────────────────────────────────────────
  console.log('2. Simultaneous bookings');
  await check('20 parallel bookings on a capacity-1 slot → exactly 1 succeeds', async () => {
    const slotId = await slotAt(lineA1, dayAt(1), 1);
    const results = await Promise.allSettled(customers.slice(2, 22).map((c) => appointments.hold(c, serviceA1.id, { slotId })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    assert.equal(ok.length, 1, `${ok.length} bookings succeeded`);
    assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.status === 409), 'losers get 409');
    const slot = await slotModel.findById(slotId);
    assert.equal(slot.reservedCount, 1);
  });
  await check('20 parallel bookings on a capacity-3 slot → exactly 3 succeed', async () => {
    const slotId = await slotAt(lineA1, dayAt(2), 3);
    const results = await Promise.allSettled(customers.slice(2, 22).map((c) => appointments.hold(c, serviceA1.id, { slotId })));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
    assert.equal((await slotModel.findById(slotId)).reservedCount, 3);
  });
  await check('an expired unpaid hold releases the slot so someone else can book it', async () => {
    const slotId = await slotAt(lineA1, dayAt(3), 1);
    const held = await appointments.hold(customers[2], serviceA1.id, { slotId });
    await rejectsWith(appointments.hold(customers[3], serviceA1.id, { slotId }), 409);
    await appointmentModel.update(held.id, { holdExpiresAt: new Date(Date.now() - 1000) });
    assert.equal(await appointments.expireHold(held.id), true);
    assert.equal((await appointmentModel.findById(held.id)).status, 'expired');
    assert.equal((await slotModel.findById(slotId)).reservedCount, 0);
    const second = await appointments.hold(customers[3], serviceA1.id, { slotId });
    assert.equal(second.status, 'held');
  });
  await check('a rejected payment cancels the booking and releases the slot', async () => {
    const slotId = await slotAt(lineA1, dayAt(4), 1);
    const held = await appointments.hold(customers[4], serviceA1.id, { slotId });
    const submission = await payments.submitTransfer(customers[4], held.reference, { transactionRef: 'WH-REJECT-1' });
    await payments.rejectPayment(admin, submission.id, 'لم يصل المبلغ');
    const after = await appointmentModel.findById(held.id);
    assert.equal(after.status, 'cancelled');
    assert.equal(after.paymentStatus, 'rejected');
    assert.equal((await slotModel.findById(slotId)).reservedCount, 0);
  });

  // ─── 3. Live-line transitions ──────────────────────────────────────────────
  console.log('3. Live lines');
  await check('ordering policies (pure function)', () => {
    const t = (id, group, minute) => ({ id, priorityGroup: group, sortAt: new Date(2026, 0, 1, 9, minute), joinedAt: new Date(2026, 0, 1, 9, minute) });
    const list = [t(1, 'walk_in', 1), t(2, 'appointment', 5), t(3, 'walk_in', 2), t(4, 'appointment', 6), t(5, 'appointment', 7)];
    assert.deepEqual(orderQueue(list, { policy: 'fifo' }).map((x) => x.id), [1, 3, 2, 4, 5]);
    assert.deepEqual(orderQueue(list, { policy: 'booked_first' }).map((x) => x.id), [2, 4, 5, 1, 3]);
    assert.deepEqual(orderQueue(list, { policy: 'interleave', ratio: 2 }).map((x) => x.id), [2, 4, 1, 5, 3]);
    // Two appointment holders were just called → a walk-in is next.
    assert.deepEqual(orderQueue(list, { policy: 'interleave', ratio: 2, recentGroups: ['appointment', 'appointment'] }).map((x) => x.id), [1, 2, 4, 3, 5]);
  });

  // Today's appointment slot on the live line (paid and confirmed by the admin) for check-ins.
  const soon = DateTime.now().setZone(TZ).plus({ minutes: 20 }).startOf('minute').toJSDate();
  const todaySlot = await slotAt(lineA2, soon, 10);
  const [a1, a2, a3, w1, w2, w3, c7, c8] = customers;
  const appts = [];
  for (const c of [a1, a2, a3]) appts.push(await bookPaid(c, serviceA2, todaySlot));
  for (const [i, ap] of appts.entries()) await lineService.checkIn([a1, a2, a3][i], ap.id);
  for (const c of [w1, w2, w3]) await lineService.joinAsCustomer(c, lineA2.id);

  await check('interleave 2:1 orders the real line correctly', async () => {
    const ordered = await orderedWaiting(lineA2, TZ);
    const byCustomer = ordered.map((x) => x.customerId);
    assert.deepEqual(byCustomer, [a1.id, a2.id, w1.id, a3.id, w2.id, w3.id]);
  });

  let calledA;
  let calledB;
  await check('two operators pressing "call next" together get different tickets', async () => {
    [calledA, calledB] = await Promise.all([
      lineService.callNext(operatorQ1, lineA2.id, 'شباك 1'),
      lineService.callNext(operatorQ2, lineA2.id, 'شباك 2'),
    ]);
    assert.ok(calledA && calledB, 'both calls returned a ticket');
    assert.notEqual(calledA.id, calledB.id);
    assert.deepEqual(new Set([calledA.customerId, calledB.customerId]), new Set([a1.id, a2.id]));
    assert.ok(calledA.actualWaitSeconds !== null, 'actual wait recorded');
  });
  await check('invalid transitions are rejected (409)', async () => {
    const waiting = (await orderedWaiting(lineA2, TZ))[0];
    await rejectsWith(lineService.complete(operatorQ1, waiting.id), 409); // waiting → completed
    await rejectsWith(lineService.restore(operatorQ1, waiting.id), 409); // waiting → restore
    await lineService.complete(operatorQ1, calledA.id);
    await rejectsWith(lineService.recall(operatorQ1, calledA.id), 409); // completed → recall
    await rejectsWith(lineService.complete(operatorQ1, calledA.id), 409); // completed twice
  });
  await check('completing an appointment ticket completes the appointment', async () => {
    const ap = await appointmentModel.findById(calledA.appointmentId);
    assert.equal(ap.status, 'completed');
  });
  await check('skip → restore puts the ticket back in the line', async () => {
    await lineService.skip(operatorQ1, calledB.id);
    await lineService.restore(operatorQ1, calledB.id);
    const ordered = await orderedWaiting(lineA2, TZ);
    assert.ok(ordered.some((x) => x.id === calledB.id));
  });
  await check('joining twice returns the same ticket (no duplicate)', async () => {
    const first = await lineService.joinAsCustomer(w1, lineA2.id);
    assert.equal(first.outcome, 'existing');
  });
  await check('walk-in ticket is upgraded on check-in instead of creating a second ticket', async () => {
    const walkIn = (await lineService.joinAsCustomer(c7, lineA2.id)).ticket;
    const ap = await bookPaid(c7, serviceA2, todaySlot);
    const ticket = await lineService.checkIn(c7, ap.id);
    assert.equal(ticket.id, walkIn.id);
    assert.equal(ticket.source, 'appointment');
    const again = await lineService.checkIn(c7, ap.id);
    assert.equal(again.id, walkIn.id);
    const rows = await query("select count(*) as n from queue_tickets where line_id = ? and customer_id = ? and status in ('waiting','called')", [lineA2.id, c7.id]);
    assert.equal(Number(rows[0].n), 1);
  });
  await check('"take a number" with an appointment today becomes a check-in', async () => {
    await bookPaid(c8, serviceA2, todaySlot);
    const result = await lineService.joinAsCustomer(c8, lineA2.id);
    assert.equal(result.outcome, 'checked_in');
    assert.equal(result.ticket.source, 'appointment');
  });
  await check('staff cancelling a checked-in appointment also removes its ticket from the line', async () => {
    const ap = await appointmentModel.findForCustomerLineDay(c8.id, lineA2.id, DateTime.now().setZone(TZ).toISODate());
    await appointments.cancelByStaff(operatorQ1, ap.id, 'طلب الزبون');
    assert.equal((await appointmentModel.findById(ap.id)).status, 'cancelled');
    const rows = await query('select status from queue_tickets where appointment_id = ?', [ap.id]);
    assert.deepEqual(rows.map((r) => r.status), ['cancelled']);
  });
  await check('"approaching" alert is sent at most once per ticket (parallel checks)', async () => {
    await Promise.all([alerts.checkLine(lineA2.id), alerts.checkLine(lineA2.id), alerts.checkLine(lineA2.id)]);
    const rows = await query(
      `select ticket_id, count(*) as n from notifications
       where kind = 'turn_approaching' and ticket_id in (select id from queue_tickets where line_id = ?) group by ticket_id`,
      [lineA2.id],
    );
    assert.ok(rows.length > 0, 'some alerts were sent');
    assert.ok(rows.every((r) => Number(r.n) === 1), `duplicates: ${JSON.stringify(rows)}`);
  });
  await check('"your turn" notification is queued when a ticket is called', async () => {
    const rows = await query("select count(*) as n from notifications where kind = 'your_turn' and ticket_id = ?", [calledA.id]);
    assert.ok(Number(rows[0].n) >= 1);
  });

  // ─── 4. Note privacy ───────────────────────────────────────────────────────
  console.log('4. Note privacy');
  await check('customer view never contains internal notes', async () => {
    await notes.addStaffNote(operatorA, { appointmentId: sample.id }, 'internal', 'سري: للموظفين فقط');
    await notes.addStaffNote(operatorA, { appointmentId: sample.id }, 'shared', 'مرئي للزبون');
    await notes.addCustomerNote(customers[0], { appointmentId: sample.id }, 'ملاحظة الزبون');
    const view = await appointments.customerView(customers[0], sample.reference);
    const kinds = view.notes.map((n) => n.kind).sort();
    assert.deepEqual(kinds, ['customer', 'shared']);
    assert.ok(!view.notes.some((n) => n.body.includes('سري')));
    const staff = await appointments.staffView(operatorA, sample.id);
    assert.equal(staff.notes.length, 3);
  });
  await check('customers cannot write internal or shared notes', async () => {
    await rejectsWith(notes.addStaffNote(customers[0], { appointmentId: sample.id }, 'internal', 'x'), 404);
    const note = await notes.addCustomerNote(customers[0], { appointmentId: sample.id }, 'y');
    assert.equal(note.kind, 'customer');
  });
  await check("customers cannot add notes to someone else's appointment", () =>
    rejectsWith(notes.addCustomerNote(customers[1], { appointmentId: sample.id }, 'z'), 404));

  // ─── 5. Payment confirmation permissions ───────────────────────────────────
  console.log('5. Payment confirmation');
  const submission = await payments.submitTransfer(customers[0], sample.reference, { transactionRef: 'WH-CHECK-1' });
  await check('submitting a transfer only sets "awaiting verification"', async () => {
    const a = await appointmentModel.findById(sample.id);
    assert.equal(a.status, 'held');
    assert.equal(a.paymentStatus, 'awaiting_verification');
    assert.equal(a.paymentConfirmedAt, null);
    assert.equal(a.holdExpiresAt, null, 'slot stays reserved until the admin decides');
  });
  await check('customer cannot confirm (403)', () => rejectsWith(payments.confirmPayment(customers[0], submission.id), 403));
  await check('company owner cannot confirm (403)', () => rejectsWith(payments.confirmPayment(ownerA, submission.id), 403));
  await check('operator cannot confirm (403)', () => rejectsWith(payments.confirmPayment(operatorA, submission.id), 403));
  await check('platform admin confirms; who and when are recorded and audited', async () => {
    await payments.confirmPayment(admin, submission.id, '127.0.0.1');
    const a = await appointmentModel.findById(sample.id);
    assert.equal(a.status, 'confirmed');
    assert.equal(a.paymentStatus, 'confirmed');
    assert.equal(a.paymentConfirmedById, admin.id);
    assert.ok(a.paymentConfirmedAt instanceof Date);
    const rows = await query("select count(*) as n from audit_logs where action = 'payment.confirm' and entity_id = ?", [submission.id]);
    assert.equal(Number(rows[0].n), 1);
  });
  await check('confirming twice is refused (409)', () => rejectsWith(payments.confirmPayment(admin, submission.id), 409));

  // ─── 6. Plans, one place per company, booked times vs. the line ───────────
  console.log('6. Plans, one place per company, booked times vs. the line');
  const paidPlan = await plan({ price: '25.00', durationDays: 30, isActive: true });
  const signup = await businessService.register(
    { companyName: `شركة ${tag}`, slug: `signup-${tag}`, category: 'clinic', ownerName: 'مالك', email: `signup-${tag}@check.test`, phone: null, password: 'Check-pass-2026' },
    '127.0.0.1',
  );
  created.businesses.push(signup.business.id);
  created.users.push(signup.owner.id);
  const newOwner = { ...signup.owner, businessName: signup.business.name };

  await check('a newly registered company is not public until its plan is approved', async () => {
    assert.equal(await businessModel.findLiveBySlug(signup.business.slug), null);
    assert.equal(businessModel.isLive(signup.business), false);
  });
  let planRequest;
  await check('a plan request waits for the admin; a second request is refused (409)', async () => {
    planRequest = await planService.requestPlan(newOwner, paidPlan.id, { transactionRef: 'WH-PLAN-1' });
    assert.equal(planRequest.status, 'pending');
    await rejectsWith(planService.requestPlan(newOwner, paidPlan.id, { transactionRef: 'WH-PLAN-2' }), 409);
    assert.equal(await businessModel.findLiveBySlug(signup.business.slug), null, 'still not public while pending');
  });
  await check('company owners cannot approve plan requests (403)', () => rejectsWith(planService.approve(newOwner, planRequest.id), 403));
  await check('admin approval activates the plan: public, with its expiry date', async () => {
    await planService.approve(admin, planRequest.id, '127.0.0.1');
    const b = await businessModel.findById(signup.business.id);
    assert.equal(b.planId, paidPlan.id);
    const days = (new Date(b.planExpiresAt) - Date.now()) / 86_400_000;
    assert.ok(days > 29.9 && days <= 30, `expires in ~30 days (got ${days.toFixed(2)})`);
    assert.ok(await businessModel.findLiveBySlug(signup.business.slug), 'public after approval');
    await rejectsWith(planService.approve(admin, planRequest.id), 409);
  });
  await check('a new company gets exactly one place, named like it, with one line', async () => {
    const places = await query('select id, name from branches where business_id = ?', [signup.business.id]);
    assert.equal(places.length, 1);
    assert.equal(places[0].name, signup.business.name);
    const lines = await query('select id from `lines` where business_id = ?', [signup.business.id]);
    assert.equal(lines.length, 1);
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
    for (const slug of ['admin', 'login', 'register', 'owner', 'business', 'map']) {
      const result = registerBusiness.safeParse({ companyName: 'x', slug, ownerName: 'y', email: 'a@b.co', password: 'Check-pass-2026' });
      assert.equal(result.success, false, `${slug} must be refused`);
    }
  });

  // A company in a time zone where it is daytime now, so "today" has room after the line.
  const zones = ['Asia/Beirut', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland'];
  const zone = zones.find((z) => { const h = DateTime.now().setZone(z).hour; return h >= 6 && h <= 17; }) ?? 'Asia/Beirut';
  const bizT = await business('مؤسسة التوقيت');
  const ownerT = await user('business_owner', { businessId: bizT.id });
  const siteT = await site(bizT, { timezone: zone });
  const lineT = await line(siteT, { avgMinutesPerCustomer: 5, countersCount: 1, queuePolicy: 'booked_first' });
  const serviceT = await service(lineT, { price: '5.00' });
  for (let i = 0; i < 10; i += 1) await lineService.addWalkIn(ownerT, lineT.id, { guestName: `زائر ${i + 1}` });
  const zoneSlot = async (minutesAhead) => {
    const dt = DateTime.now().setZone(zone).plus({ minutes: minutesAhead }).startOf('minute');
    await slotModel.insertMany([{ businessId: lineT.businessId, branchId: lineT.branchId, lineId: lineT.id, startsAt: dt.toJSDate(), localDate: dt.toISODate(), localTime: dt.toFormat('HH:mm'), durationMinutes: 20, capacity: 1 }]);
    const [rows] = await pool.query('select id from appointment_slots where line_id = ? and starts_at = ?', [lineT.id, dt.toJSDate()]);
    return rows[0].id;
  };

  await check('10 walk-ins × 5 min: slots in the next 50 minutes today cannot be booked (409)', async () => {
    const timeline = await lineTimeline(lineT, siteT);
    const minutes = (timeline.queueEnd - Date.now()) / 60_000;
    assert.ok(minutes > 49 && minutes <= 50.1, `queue ends in ~50 min (got ${minutes.toFixed(1)})`);
    const slotId = await zoneSlot(30);
    const slots = await availability.bookableSlots(lineT, siteT, DateTime.now().setZone(zone).toISODate());
    assert.equal(slots.find((x) => x.id === slotId)?.blockedByLine, true, 'shown as blocked');
    await rejectsWith(appointments.hold(customers[22], serviceT.id, { slotId }), 409);
  });
  let bookedLater;
  await check('a slot after the projected line can be booked', async () => {
    const slotId = await zoneSlot(70);
    bookedLater = await appointments.hold(customers[22], serviceT.id, { slotId });
    assert.ok(['held', 'confirmed'].includes(bookedLater.status), bookedLater.status);
    assert.equal((await slotModel.findById(slotId)).reservedCount, 1);
  });
  await check('walk-ins who join later are projected around the booked time', async () => {
    let last;
    for (let i = 0; i < 5; i += 1) last = await lineService.addWalkIn(ownerT, lineT.id, { guestName: `متأخر ${i + 1}` });
    const timeline = await lineTimeline(lineT, siteT);
    // The booking (~70–90 min) stays free: no walk-in is projected inside it, the last one comes after.
    const bookedFrom = (new Date(bookedLater.startsAt) - Date.now()) / 60_000;
    const bookedTo = bookedFrom + 20;
    const waiting = await orderedWaiting(lineT, zone);
    for (const ticket of waiting) {
      const start = timeline.forTicket(ticket.id).waitMinutes;
      assert.ok(start + 5 <= bookedFrom + 0.01 || start >= bookedTo - 0.01, `walk-in at ${start.toFixed(1)} min overlaps the booking ${bookedFrom.toFixed(1)}–${bookedTo.toFixed(1)}`);
    }
    const lastStart = timeline.forTicket(last.id).waitMinutes;
    assert.ok(lastStart >= bookedTo - 0.01, `15th walk-in starts after the booking (got ${lastStart.toFixed(1)} min)`);
  });

  // ─── 7. Guests ─────────────────────────────────────────────────────────────
  console.log('7. Guests (take a number without an account)');
  const lineG = await line(siteA, { codePrefix: 'G' });
  const lineL = await line(siteA, { codePrefix: 'L', requireLogin: true });
  const deviceA = newDevice();
  const deviceB = newDevice();
  const asDevice = (deviceHash) => ({ user: null, deviceHash });
  let guestTicket;

  await check('a guest takes a number with no account; the same device gets the same ticket back', async () => {
    const { ticket, outcome } = await lineService.joinAsGuest(deviceA, lineG.id);
    assert.equal(outcome, 'created');
    assert.equal(ticket.customerId, null);
    assert.equal(ticket.deviceHash, deviceA);
    const again = await lineService.joinAsGuest(deviceA, lineG.id);
    assert.equal(again.outcome, 'existing');
    assert.equal(again.ticket.id, ticket.id);
    guestTicket = ticket;
  });
  await check('another device or account with the link can watch but not change the ticket (404)', async () => {
    const token = guestTicket.trackingToken;
    assert.equal((await lineService.ticketView(token, asDevice(deviceB))).owner, false);
    assert.equal((await lineService.ticketView(token, asDevice(deviceA))).owner, true);
    await rejectsWith(lineService.cancelByToken(token, asDevice(deviceB)), 404);
    await rejectsWith(lineService.cancelByToken(token, { user: customers[20], deviceHash: null }), 404);
  });
  await check('a login-only line refuses guests (401) and takes customers', async () => {
    await rejectsWith(lineService.joinAsGuest(deviceA, lineL.id), 401);
    assert.equal((await lineService.joinAsCustomer(customers[21], lineL.id)).outcome, 'created');
  });
  await check('a guest\'s "your turn" goes by push to their device, never by SMS', async () => {
    await notificationService.registerPushToken(asDevice(deviceA), `mock-device-${randomToken(12)}`, 'check');
    await lineService.callTicket(operatorQ1, guestTicket.id, 'شباك 1');
    await new Promise((resolve) => setTimeout(resolve, 300)); // sending runs after commit
    const [rows] = await pool.query('select channel, device_hash from notifications where ticket_id = ?', [guestTicket.id]);
    assert.ok(rows.some((r) => r.channel === 'push' && r.device_hash === deviceA), 'push to the device');
    assert.ok(!rows.some((r) => r.channel === 'sms'), 'no SMS for a guest');
  });
  await check('logging in moves the guest\'s number (and push) to the account', async () => {
    const customer = customers[22];
    assert.equal(await lineService.claimGuestTickets(customer, deviceA), 1);
    const ticket = await ticketModel.findById(guestTicket.id);
    assert.equal(ticket.customerId, customer.id);
    assert.equal(ticket.deviceHash, null);
    assert.equal(access.ownsTicket(ticket, { user: customer, deviceHash: null }), true);
    assert.equal(access.ownsTicket(ticket, asDevice(deviceA)), false);
    const [tokens] = await pool.query('select user_id from push_tokens where device_hash = ?', [deviceA]);
    assert.ok(tokens.length && tokens.every((r) => r.user_id === customer.id));
  });
  await check('a guest number in a line where the account already has one stays a guest number', async () => {
    const customer = customers[23];
    await lineService.joinAsCustomer(customer, lineG.id);
    const { ticket } = await lineService.joinAsGuest(deviceB, lineG.id);
    assert.equal(await lineService.claimGuestTickets(customer, deviceB), 0);
    assert.equal((await ticketModel.findById(ticket.id)).deviceHash, deviceB);
  });

  // Same rules through the real routes: cookies, CSRF, redirects.
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const guest = browser(base);
  try {
    const other = browser(base);
    let trackerPath;
    await check('HTTP: a guest takes a number from the company page, gets a device cookie and a ticket page with controls', async () => {
      const page = await guest.request(`/${bizA.slug}`);
      assert.equal(page.status, 200);
      assert.ok(page.html.includes(serviceA1.name), 'the company page lists its services');
      const join = await guest.request(`/lines/${lineG.id}/join`, { method: 'POST', form: { _csrf: csrfOf(page.html) } });
      assert.equal(join.status, 302, `join answered ${join.status}`);
      assert.match(join.location ?? '', /^\/t\/[\w-]+$/);
      assert.ok(guest.cookies.get('did'), 'device cookie set');
      trackerPath = join.location;
      const tracker = await guest.request(trackerPath);
      assert.equal(tracker.status, 200);
      assert.ok(tracker.html.includes(`action="${trackerPath}/cancel"`), 'cancel form shown to the owner');
    });
    await check('HTTP: another browser with the link sees it read-only; cancel answers 404', async () => {
      const tracker = await other.request(trackerPath);
      assert.equal(tracker.status, 200);
      assert.ok(!tracker.html.includes(`action="${trackerPath}/cancel"`), 'no cancel form');
      assert.equal((await other.request(`${trackerPath}/cancel`, { method: 'POST', form: { _csrf: csrfOf(tracker.html) } })).status, 404);
    });
    await check('HTTP: booking a service needs an account (a guest is sent to the login page)', async () => {
      const tracker = await guest.request(trackerPath);
      const res = await guest.request(`/book/${bizA.slug}/${serviceA1.id}`, { method: 'POST', form: { _csrf: csrfOf(tracker.html), slotId: '1' } });
      assert.equal(res.status, 302);
      assert.match(res.location ?? '', /^\/login\?next=/);
    });
    await check('HTTP: the guest who took the number can cancel it', async () => {
      const tracker = await guest.request(trackerPath);
      const res = await guest.request(`${trackerPath}/cancel`, { method: 'POST', form: { _csrf: csrfOf(tracker.html) } });
      assert.equal(res.status, 302);
      const ticket = await ticketModel.findByToken(trackerPath.slice(3));
      assert.equal(ticket.status, 'cancelled');
    });
    await check('HTTP: old place links (/b/<place>, /<company>/<place>) move to the company link (301)', async () => {
      const old = await other.request(`/b/${siteA.slug}`);
      assert.equal(old.status, 301);
      assert.equal(old.location, `/${bizA.slug}`);
      const nested = await other.request(`/${bizA.slug}/${siteA.slug}`);
      assert.equal(nested.status, 301);
      assert.equal(nested.location, `/${bizA.slug}`);
    });
    await check('HTTP: the search page finds a company by a service name', async () => {
      const res = await other.request(`/?q=${encodeURIComponent(serviceA1.name)}`);
      assert.equal(res.status, 200);
      assert.ok(res.html.includes(bizA.name), 'company listed');
      assert.ok(!res.html.includes(fx.bizB.name), 'a company without that service is not listed');
    });
  } finally {
    // The HTTP guest's device hash only exists server side: register it for cleanup.
    const key = guest.cookies.get('did');
    if (key) created.devices.push(deviceHashOf(key));
    await new Promise((resolve) => server.close(resolve));
  }

  // ─── 8. Services and prices ────────────────────────────────────────────────
  console.log('8. Services, prices and the platform fee');
  await check('a booking keeps the price it was made at: service price + platform fee', async () => {
    const slotId = await slotAt(lineA1, dayAt(6), 1);
    const booked = await appointments.hold(customers[5], serviceA1.id, { slotId });
    assert.equal(cents(booked.servicePrice), 1000);
    assert.equal(cents(booked.platformFee), cents(fee));
    assert.equal(cents(booked.amountDue), 1000 + cents(fee));
    assert.equal(booked.serviceName, serviceA1.name);
    await catalog.update(ownerA, serviceA1.id, { name: serviceA1.name, price: '12.50', lineId: lineA1.id }, '127.0.0.1');
    const after = await appointmentModel.findById(booked.id);
    assert.equal(cents(after.amountDue), 1000 + cents(fee), 'a later price change does not touch the booking');
  });
  await check("another company's owner cannot open or edit a service, nor sell on another company's line (404/400)", async () => {
    await rejectsWith(catalog.serviceForOwner(ownerB, serviceA1.id), 404);
    await rejectsWith(catalog.update(ownerB, serviceA1.id, { name: 'x', price: '1', lineId: lineA1.id }), 404);
    await rejectsWith(catalog.create(ownerB, { name: 'x', price: '1', lineId: lineA1.id }), 400);
  });
  await check('a hidden service cannot be booked (404)', async () => {
    const hidden = await service(lineA1, { name: `مخفية ${tag}`, isActive: false });
    const slotId = await slotAt(lineA1, dayAt(7), 1);
    await rejectsWith(appointments.hold(customers[6], hidden.id, { slotId }), 404);
  });
  await check('settlement: paid = company share + platform fees; only the admin sees it', async () => {
    // Payments are dated in UTC: a window around today covers every confirmation made by this run.
    const period = { from: DateTime.utc().minus({ days: 1 }).toISODate(), to: DateTime.utc().plus({ days: 1 }).toISODate() };
    const { rows } = await reports.settlementReport(admin, period);
    const row = rows.find((r) => r.business_id === bizA.id);
    assert.ok(row, 'company A is in the settlement');
    const [expected] = await query(
      `select count(*) as n, sum(amount_due) as total, sum(platform_fee) as fees from appointments
       where business_id = ? and payment_status = 'confirmed'`,
      [bizA.id],
    );
    assert.equal(row.count, Number(expected.n));
    assert.equal(cents(row.total), cents(expected.total));
    assert.equal(cents(row.platform_fees), cents(fee) * Number(expected.n));
    assert.equal(cents(row.company_share) + cents(row.platform_fees), cents(row.total));
    await rejectsWith(reports.settlementReport(ownerA, period), 403);
  });

  // ─── 9. Search ranking ─────────────────────────────────────────────────────
  console.log('9. Search ranking');
  await check('company stats count paid bookings, served numbers and ratings', async () => {
    const completed = await appointmentModel.findById(calledA.appointmentId);
    const reviewer = customers.find((c) => c.id === completed.customerId);
    await reviews.create(reviewer, completed.reference, { rating: 4, comment: 'جيد' });
    await businessModel.refreshStats(bizA.id);
    const b = await businessModel.findById(bizA.id);
    const [expected] = await query(
      `select (select count(*) from appointments where business_id = ? and status in ('confirmed','checked_in','completed','no_show'))
            + (select count(*) from queue_tickets where business_id = ? and status in ('called','completed')) as n`,
      [bizA.id, bizA.id],
    );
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
  await check('a company without a live plan never shows in search', async () => {
    assert.ok(!(await order({ sort: 'popular' })).includes(hidden.id));
    await businessModel.update(ranked.busy.id, { planExpiresAt: new Date(Date.now() - 60_000) });
    assert.ok(!(await order({ sort: 'popular' })).includes(ranked.busy.id), 'an expired plan hides it');
  });

  // ─── 10. The one reminder, 15 minutes before ───────────────────────────────
  console.log(`10. Reminder ${env.REMINDER_MINUTES_BEFORE} minutes before`);
  await check('a confirmed appointment gets one reminder inside the window, never twice', async () => {
    const inWindow = await bookPaid(customers[7], serviceA1, await slotAt(lineA1, dayAt(8), 1));
    const later = await bookPaid(customers[8], serviceA1, await slotAt(lineA1, dayAt(9), 1));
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
} finally {
  // Let background alert checks (fired after each queue change) finish before deleting fixtures.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await cleanup();
}

console.log(`\n${failed ? '❌' : '✅'} ${passed} passed, ${failed} failed\n`);
await pool.end();
process.exit(failed ? 1 : 0);
