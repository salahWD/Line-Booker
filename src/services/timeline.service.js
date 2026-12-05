// Today's projected timeline of a line: who is served when, at each counter.
//
// Booked dates come first: every appointment still to be served reserves one counter for its
// slot (e.g. 10:30–10:50). Walk-ins ("take a number") fill the time around those bookings, in
// call order, at the line's pace. Two rules follow from it:
//   • a walk-in's estimated time skips the booked times (estimate.service);
//   • a free slot can't be booked while the projected walk-in line still runs over it
//     (availability.service + appointment.service). Example: 10 walk-ins × 5 min on one counter
//     → nobody can book the next 50 minutes; later slots stay bookable.
import * as ticketModel from '../models/ticket.model.js';
import * as appointmentModel from '../models/appointment.model.js';
import * as estimate from './estimate.service.js';
import { orderedWaiting } from './queueOrder.service.js';
import { todayIn } from '../utils/dates.js';

const MIN = 60_000;

/**
 * Pure projection (all times in ms).
 * @param {object} input
 * @param {number} input.now
 * @param {number} input.serviceMinutes  minutes one counter spends on one walk-in
 * @param {number} input.counters
 * @param {number[]} input.inServiceUntil  when each person now at a counter is expected to leave
 * @param {{id, start: number, minutes: number}[]} input.booked  appointments still to be served
 * @param {{id}[]} input.walkIns  waiting walk-ins in call order
 * @returns {{ walkInStart: Map<id, number>, bookedStart: Map<id, number>, queueEnd: number }}
 *          queueEnd = when the last waiting walk-in is expected to be done (now if none)
 */
export function project({ now, serviceMinutes, counters, inServiceUntil = [], booked = [], walkIns = [] }) {
  const d = Math.max(0.5, serviceMinutes) * MIN;
  const desks = Array.from({ length: Math.max(1, counters) }, () => ({ freeAt: now, busy: [] }));

  // 1. People at a counter right now.
  for (const until of [...inServiceUntil].sort((a, b) => a - b)) {
    const desk = desks.reduce((best, x) => (x.freeAt < best.freeAt ? x : best));
    desk.freeAt = Math.max(desk.freeAt, until);
  }

  // 2. Booked times: each takes a counter that is free for its whole slot when possible.
  const bookedStart = new Map();
  const overlaps = (desk, start, end) => desk.busy.some((b) => b.start < end && start < b.end);
  for (const b of [...booked].sort((x, y) => x.start - y.start)) {
    const start = Math.max(b.start, now);
    const end = start + b.minutes * MIN;
    if (end <= now) continue;
    const desk =
      desks.find((x) => x.freeAt <= start && !overlaps(x, start, end)) ??
      desks.find((x) => !overlaps(x, start, end)) ??
      desks[0];
    desk.busy.push({ start, end });
    bookedStart.set(b.id, start);
  }
  for (const desk of desks) desk.busy.sort((x, y) => x.start - y.start);

  // 3. Walk-ins, in order, each at the earliest counter time that does not run into a booking.
  const earliestOn = (desk) => {
    let t = desk.freeAt;
    for (const b of desk.busy) {
      if (b.end <= t) continue;
      if (b.start >= t + d) break;
      t = b.end;
    }
    return t;
  };
  const walkInStart = new Map();
  let queueEnd = now;
  for (const w of walkIns) {
    let best = null;
    let bestT = Infinity;
    for (const desk of desks) {
      const t = earliestOn(desk);
      if (t < bestT) {
        bestT = t;
        best = desk;
      }
    }
    best.freeAt = bestT + d;
    walkInStart.set(w.id, bestT);
    queueEnd = Math.max(queueEnd, bestT + d);
  }
  return { walkInStart, bookedStart, queueEnd };
}

/**
 * Loads today's state of a line and projects it.
 * Returns helpers that give the estimate of a waiting ticket or of a new walk-in, and the
 * time until which the walk-in line keeps the counters busy (`queueEnd`, a Date).
 */
export async function lineTimeline(line, branch, { tx = null, now = new Date() } = {}) {
  const date = todayIn(branch.timezone);
  const ordered = await orderedWaiting(line, branch.timezone, tx);
  const called = await ticketModel.listByStatus(line.id, date, ['called'], tx);
  const bookedRows = await appointmentModel.bookedTimesForLineDay(line.id, date, tx);
  const stats = await estimate.getStats(line, branch.timezone);

  const nowMs = now.getTime();
  // Minutes one counter spends per walk-in; people who never show up shorten the line.
  const serviceMinutes = stats.pace * Math.max(1, line.countersCount) * (1 - stats.skipRate);
  const inServiceUntil = called.map((x) => {
    const since = new Date(x.lastCalledAt ?? x.firstCalledAt ?? now).getTime();
    return Math.max(nowMs + serviceMinutes * 0.25 * MIN, since + serviceMinutes * MIN);
  });

  // Appointment holders waiting with priority are served at their booked time; a late holder
  // (no longer in the "appointment" group) is a walk-in like everyone else.
  const priorityByAppointment = new Map(ordered.filter((x) => x.appointmentId).map((x) => [x.appointmentId, x]));
  const booked = [];
  for (const row of bookedRows) {
    const ticket = priorityByAppointment.get(row.id);
    if (row.status === 'checked_in' && (!ticket || ticket.priorityGroup !== 'appointment')) continue;
    let start = new Date(row.startsAt).getTime();
    let minutes = row.durationMinutes;
    // Not here yet and the slot already started: only the rest of their slot stays reserved.
    if (row.status !== 'checked_in' && start < nowMs) {
      minutes = (start + minutes * MIN - nowMs) / MIN;
      start = nowMs;
      if (minutes <= 0) continue;
    }
    booked.push({ id: row.id, start, minutes, ticketId: ticket?.id ?? null });
  }
  const walkIns = ordered.filter((x) => x.priorityGroup !== 'appointment');
  const projection = project({ now: nowMs, serviceMinutes, counters: line.countersCount, inServiceUntil, booked, walkIns });

  const bookedBefore = (time) => booked.filter((b) => projection.bookedStart.has(b.id) && projection.bookedStart.get(b.id) < time).length;
  const walkInsBefore = (time) => [...projection.walkInStart.values()].filter((t) => t < time).length;
  const shape = (start, ahead, method) => ({ waitMinutes: Math.max(0, (start - nowMs) / MIN), ahead, method });

  return {
    stats,
    serviceMinutes,
    waitingCount: ordered.length,
    queueEnd: new Date(projection.queueEnd),

    /** Estimate for a waiting ticket (walk-in or appointment holder), or null. */
    forTicket(ticketId) {
      const index = walkIns.findIndex((x) => x.id === ticketId);
      if (index !== -1) {
        const start = projection.walkInStart.get(ticketId);
        return shape(start, index + bookedBefore(start), stats.method);
      }
      const b = booked.find((x) => x.ticketId === ticketId);
      if (b && projection.bookedStart.has(b.id)) {
        const start = projection.bookedStart.get(b.id);
        return shape(start, walkInsBefore(start) + bookedBefore(start), 'booked');
      }
      return null;
    },

    /** Estimate for someone who takes a number right now. */
    forNewWalkIn() {
      const extra = { id: '__new__' };
      const p = project({ now: nowMs, serviceMinutes, counters: line.countersCount, inServiceUntil, booked, walkIns: [...walkIns, extra] });
      const start = p.walkInStart.get(extra.id);
      return shape(start, walkIns.length + booked.filter((b) => p.bookedStart.get(b.id) < start).length, stats.method);
    },

    /** True when the walk-in line is projected to still be running at `startsAt`. */
    blocksSlot(startsAt) {
      return new Date(startsAt).getTime() < projection.queueEnd;
    },
  };
}
