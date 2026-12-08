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

/** Appointments per service (bookings made before services existed are grouped by department). */
export async function appointmentSummary(f) {
  const result = await rows(sql`
    select coalesce(a.service_name, d.name) as service_name,
           count(*) as total,
           sum(a.status = 'completed') as completed,
           sum(a.status = 'no_show') as no_show,
           sum(a.status = 'cancelled') as cancelled,
           sum(a.status = 'expired') as expired,
           sum(a.status in ('held', 'confirmed')) as open
    from appointments a
    join departments d on d.id = a.department_id
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by coalesce(a.service_name, d.name)
    order by service_name
  `);
  return numbers(result, ['total', 'completed', 'no_show', 'cancelled', 'expired', 'open']);
}

/**
 * The company's income per service: its share of each booking (what the customer paid minus the
 * platform fee). Expected = bookings not cancelled/expired; confirmed = verified by the admin.
 */
export async function feeSummary(f) {
  const result = await rows(sql`
    select coalesce(a.service_name, d.name) as service_name, a.currency,
           sum(a.status not in ('cancelled', 'expired')) as bookings,
           coalesce(sum(case when a.payment_status <> 'not_required' and a.status not in ('cancelled', 'expired')
                             then a.amount_due - a.platform_fee end), 0) as expected,
           coalesce(sum(case when a.payment_status = 'confirmed' then a.amount_due - a.platform_fee end), 0) as confirmed,
           sum(a.payment_status = 'awaiting_verification') as awaiting
    from appointments a
    join departments d on d.id = a.department_id
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by coalesce(a.service_name, d.name), a.currency
    order by service_name, a.currency
  `);
  return numbers(result, ['bookings', 'expected', 'confirmed', 'awaiting']);
}

export async function appointmentsDaily(f) {
  const result = await rows(sql`
    select a.local_date as day,
           sum(a.status = 'completed') as completed,
           sum(a.status = 'no_show') as no_show,
           sum(a.status in ('cancelled', 'expired')) as cancelled,
           sum(a.status in ('held', 'confirmed')) as open
    from appointments a
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by a.local_date order by a.local_date
  `);
  return numbers(result, ['completed', 'no_show', 'cancelled', 'open']);
}

/**
 * Platform admin: payments it confirmed, per company and currency, for manual settlement.
 * total = what customers paid; platform_fees = the platform's share; company_share = what to
 * pay the company.
 */
export async function settlement({ from, to }) {
  const result = await rows(sql`
    select bu.id as business_id, bu.name as business_name, a.currency,
           count(*) as count, sum(a.amount_due) as total,
           sum(a.platform_fee) as platform_fees, sum(a.amount_due - a.platform_fee) as company_share
    from appointments a
    join businesses bu on bu.id = a.business_id
    where a.payment_status = 'confirmed'
      and a.payment_confirmed_at >= ${from}
      and a.payment_confirmed_at < date_add(${to}, interval 1 day)
    group by bu.id, bu.name, a.currency
    order by bu.name, bu.id, a.currency
  `);
  return numbers(result, ['count', 'total', 'platform_fees', 'company_share']);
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
