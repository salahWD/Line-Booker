// Report queries (aggregates). Dates are the company's local calendar days ('YYYY-MM-DD').
// MySQL returns SUM/AVG as decimal strings, so every query converts its numeric fields.
// `sum(condition)` counts the rows where the condition is true (MySQL booleans are 0/1).
import { sql } from 'drizzle-orm';
import { rows, numbers } from './db-helpers.js';
import { todayIn } from '../utils/dates.js';

/** Optional filters shared by the owner reports. */
function filters(alias, { businessId, departmentId }) {
  const parts = [];
  if (businessId) parts.push(sql`and ${sql.raw(alias)}.business_id = ${businessId}`);
  if (departmentId) parts.push(sql`and ${sql.raw(alias)}.department_id = ${departmentId}`);
  return sql.join(parts, sql` `);
}

/**
 * Work per department (client feedback round 2): consultations and services (booked from the
 * doctor's offer) are counted apart, so "completed" shows the work done in each department.
 */
export async function appointmentSummary(f) {
  const result = await rows(sql`
    select d.id as department_id, d.name as department_name,
           count(*) as total,
           sum(a.status = 'completed' and a.offer_id is null) as consultations_done,
           sum(a.status = 'completed' and a.offer_id is not null) as services_done,
           sum(a.status = 'completed') as completed,
           sum(a.status = 'no_show') as no_show,
           sum(a.status = 'cancelled') as cancelled,
           sum(a.status = 'expired') as expired,
           sum(a.status in ('held', 'pending', 'confirmed')) as open
    from appointments a
    join departments d on d.id = a.department_id
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by d.id, d.name
    order by d.sort_order, d.name, d.id
  `);
  return numbers(result, ['total', 'consultations_done', 'services_done', 'completed', 'no_show', 'cancelled', 'expired', 'open']);
}

/**
 * The clinic's income per department, over kept bookings (confirmed, completed, no-show):
 * online = paid through the site (checked by the admin), cash = to collect at the clinic,
 * commission = the platform's fee on each kept booking, share = online + cash - commission.
 */
export async function feeSummary(f) {
  const result = await rows(sql`
    select d.id as department_id, d.name as department_name, a.currency,
           count(*) as bookings,
           coalesce(sum(case when a.payment_method = 'online' and a.payment_status = 'confirmed' then a.amount_due end), 0) as online,
           coalesce(sum(case when a.payment_method = 'cash' then a.amount_due end), 0) as cash,
           coalesce(sum(a.platform_fee), 0) as commission,
           coalesce(sum(case when a.payment_method = 'online' and a.payment_status = 'confirmed' then a.amount_due end), 0)
             + coalesce(sum(case when a.payment_method = 'cash' then a.amount_due end), 0)
             - coalesce(sum(a.platform_fee), 0) as share
    from appointments a
    join departments d on d.id = a.department_id
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
      and a.status in ('confirmed', 'completed', 'no_show')
    group by d.id, d.name, a.currency
    order by d.sort_order, d.name, d.id, a.currency
  `);
  return numbers(result, ['bookings', 'online', 'cash', 'commission', 'share']);
}

export async function appointmentsDaily(f) {
  const result = await rows(sql`
    select a.local_date as day,
           sum(a.status = 'completed') as completed,
           sum(a.status = 'no_show') as no_show,
           sum(a.status in ('cancelled', 'expired')) as cancelled,
           sum(a.status in ('held', 'pending', 'confirmed')) as open
    from appointments a
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by a.local_date order by a.local_date
  `);
  return numbers(result, ['completed', 'no_show', 'cancelled', 'open']);
}

/**
 * Platform admin: what to settle with each company for the appointment days in the period
 * (client feedback round 2: the commission is paid by the clinic, never added to the price).
 * Every kept booking (confirmed, completed, no-show; cancelled ones never count) owes the commission
 * fixed on it (platform_fee). Online payments went to the platform's Whish account; cash went to the clinic.
 *   online_total = what patients paid online   cash_count = bookings paid at the clinic
 *   commission   = every kept booking's fee    net = online_total - commission
 * net > 0: the platform sends it to the clinic. net < 0: the clinic owes it to the platform.
 */
export async function settlement({ from, to }) {
  const result = await rows(sql`
    select bu.id as business_id, bu.name as business_name, a.currency,
           count(*) as count,
           sum(a.payment_method = 'online' and a.payment_status = 'confirmed') as online_count,
           sum(case when a.payment_method = 'online' and a.payment_status = 'confirmed' then a.amount_due else 0 end) as online_total,
           sum(a.payment_method = 'cash') as cash_count,
           sum(a.platform_fee) as commission,
           sum(case when a.payment_method = 'online' and a.payment_status = 'confirmed' then a.amount_due else 0 end) - sum(a.platform_fee) as net
    from appointments a
    join businesses bu on bu.id = a.business_id
    where a.status in ('confirmed', 'completed', 'no_show')
      and a.local_date >= ${from} and a.local_date <= ${to}
    group by bu.id, bu.name, a.currency
    order by bu.name, bu.id, a.currency
  `);
  return numbers(result, ['count', 'online_count', 'online_total', 'cash_count', 'commission', 'net']);
}

/** Owner dashboard numbers ("today" in the company's own time zone). */
export async function ownerToday(businessId) {
  const [branch] = await rows(sql`select id, timezone from branches where business_id = ${businessId} order by is_active desc, id limit 1`);
  if (!branch) return null;
  const today = todayIn(branch.timezone);
  const [row] = await rows(sql`
    select
      (select count(*) from appointments a where a.branch_id = ${branch.id} and a.local_date = ${today}
         and a.status in ('confirmed', 'completed', 'no_show')) as appointments_today,
      (select count(*) from appointments a where a.branch_id = ${branch.id} and a.local_date > ${today}
         and a.status = 'confirmed') as upcoming,
      (select count(*) from appointments a where a.branch_id = ${branch.id} and a.status = 'held') as awaiting_payment
  `);
  return { ...numbers([row], ['appointments_today', 'upcoming', 'awaiting_payment'])[0], today, timezone: branch.timezone };
}

/** Platform admin overview: today's bookings across every company (UTC day). */
export async function bookingsToday() {
  const [row] = await rows(sql`
    select count(*) as n from appointments
    where created_at >= utc_date() and status not in ('expired')
  `);
  return Number(row.n);
}
