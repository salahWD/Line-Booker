// Report queries (aggregates). Dates are the company's local calendar days ('YYYY-MM-DD').
// MySQL returns SUM/AVG as decimal strings, so every query converts its numeric fields.
// `sum(condition)` counts the rows where the condition is true (MySQL booleans are 0/1).
import { sql } from 'drizzle-orm';
import { rows, numbers } from './db-helpers.js';
import { todayIn } from '../utils/dates.js';

/** Optional filters shared by the owner reports. */
function filters(alias, { businessId, lineId }) {
  const parts = [];
  if (businessId) parts.push(sql`and ${sql.raw(alias)}.business_id = ${businessId}`);
  if (lineId) parts.push(sql`and ${sql.raw(alias)}.line_id = ${lineId}`);
  return sql.join(parts, sql` `);
}

export async function appointmentSummary(f) {
  const result = await rows(sql`
    select a.line_id, l.name as line_name,
           count(*) as total,
           sum(a.status = 'completed') as completed,
           sum(a.status = 'no_show') as no_show,
           sum(a.status = 'cancelled') as cancelled,
           sum(a.status = 'expired') as expired,
           sum(a.status in ('held', 'confirmed', 'checked_in')) as open
    from appointments a
    join \`lines\` l on l.id = a.line_id
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by a.line_id, l.name
    order by l.name
  `);
  return numbers(result, ['total', 'completed', 'no_show', 'cancelled', 'expired', 'open']);
}

/**
 * The company's income per service: its share of each booking (what the customer paid minus the
 * platform fee). Expected = bookings not cancelled/expired; confirmed = verified by the admin.
 */
export async function feeSummary(f) {
  const result = await rows(sql`
    select coalesce(a.service_name, l.name) as service_name, a.currency,
           sum(a.status not in ('cancelled', 'expired')) as bookings,
           coalesce(sum(case when a.payment_status <> 'not_required' and a.status not in ('cancelled', 'expired')
                             then a.amount_due - a.platform_fee end), 0) as expected,
           coalesce(sum(case when a.payment_status = 'confirmed' then a.amount_due - a.platform_fee end), 0) as confirmed,
           sum(a.payment_status = 'awaiting_verification') as awaiting
    from appointments a
    join \`lines\` l on l.id = a.line_id
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by coalesce(a.service_name, l.name), a.currency
    order by service_name, a.currency
  `);
  return numbers(result, ['bookings', 'expected', 'confirmed', 'awaiting']);
}

/** Continuous 90th percentile (same result as PostgreSQL's percentile_cont(0.9)). */
function p90(sortedValues) {
  if (!sortedValues.length) return null;
  const pos = (sortedValues.length - 1) * 0.9;
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  return sortedValues[low] + (sortedValues[high] - sortedValues[low]) * (pos - low);
}

/**
 * Line activity: volume, real waiting time and estimate accuracy.
 * "within range" = the real wait (join → first call) fell inside the range shown at join time.
 */
export async function ticketSummary(f) {
  const result = await rows(sql`
    select t.line_id, l.name as line_name,
           count(*) as total,
           sum(t.source = 'walk_in') as walk_ins,
           sum(t.source = 'appointment') as from_appointments,
           sum(t.status = 'completed') as served,
           sum(t.status in ('skipped', 'cancelled', 'expired')) as not_served,
           round(avg(t.actual_wait_seconds) / 60.0, 1) as avg_wait,
           sum(t.actual_wait_seconds is not null and t.estimate_low_min is not null) as estimated,
           sum(t.actual_wait_seconds is not null and t.estimate_low_min is not null
               and t.actual_wait_seconds / 60.0 between t.estimate_low_min and t.estimate_high_min) as within_range,
           round(avg(case when t.actual_wait_seconds is not null and t.estimate_low_min is not null
                          then abs(t.actual_wait_seconds / 60.0 - (t.estimate_low_min + t.estimate_high_min) / 2.0) end), 1) as mae
    from queue_tickets t
    join \`lines\` l on l.id = t.line_id
    where t.service_date between ${f.from} and ${f.to} ${filters('t', f)}
    group by t.line_id, l.name
    order by l.name
  `);
  numbers(result, ['total', 'walk_ins', 'from_appointments', 'served', 'not_served', 'avg_wait', 'estimated', 'within_range', 'mae']);

  // 90th percentile of the real wait per line (MySQL has no percentile function).
  const waits = await rows(sql`
    select t.line_id, t.actual_wait_seconds as w
    from queue_tickets t
    where t.service_date between ${f.from} and ${f.to} ${filters('t', f)} and t.actual_wait_seconds is not null
    order by t.line_id, t.actual_wait_seconds
  `);
  const byLine = new Map();
  for (const { line_id: lineId, w } of waits) {
    if (!byLine.has(lineId)) byLine.set(lineId, []);
    byLine.get(lineId).push(Number(w));
  }
  for (const row of result) {
    const value = p90(byLine.get(row.line_id) ?? []);
    row.p90_wait = value == null ? null : Math.round((value / 60) * 10) / 10;
  }
  return result;
}

export async function appointmentsDaily(f) {
  const result = await rows(sql`
    select a.local_date as day,
           sum(a.status = 'completed') as completed,
           sum(a.status = 'no_show') as no_show,
           sum(a.status in ('cancelled', 'expired')) as cancelled,
           sum(a.status in ('held', 'confirmed', 'checked_in')) as open
    from appointments a
    where a.local_date between ${f.from} and ${f.to} ${filters('a', f)}
    group by a.local_date order by a.local_date
  `);
  return numbers(result, ['completed', 'no_show', 'cancelled', 'open']);
}

export async function ticketsDaily(f) {
  const result = await rows(sql`
    select t.service_date as day, count(*) as tickets,
           round(avg(t.actual_wait_seconds) / 60.0, 1) as avg_wait
    from queue_tickets t
    where t.service_date between ${f.from} and ${f.to} ${filters('t', f)}
    group by t.service_date order by t.service_date
  `);
  return numbers(result, ['tickets', 'avg_wait']);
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

/** Owner dashboard numbers for today ("today" in the company's own time zone). */
export async function ownerToday(businessId) {
  const branchRows = await rows(sql`select id, name, timezone from branches where business_id = ${businessId} order by is_active desc, id limit 1`);
  const result = [];
  for (const b of branchRows) {
    const today = todayIn(b.timezone);
    const [row] = await rows(sql`
      select
        (select count(*) from queue_tickets t where t.branch_id = ${b.id} and t.service_date = ${today}) as tickets_today,
        (select count(*) from queue_tickets t where t.branch_id = ${b.id} and t.status = 'waiting') as waiting_now,
        (select count(*) from appointments a where a.branch_id = ${b.id} and a.local_date = ${today}
           and a.status in ('confirmed', 'checked_in', 'completed')) as appointments_today,
        (select count(*) from appointments a where a.branch_id = ${b.id} and a.payment_status = 'awaiting_verification') as awaiting_payments
    `);
    result.push({ branch_id: b.id, branch_name: b.name, ...row });
  }
  return numbers(result, ['tickets_today', 'waiting_now', 'appointments_today', 'awaiting_payments']);
}
