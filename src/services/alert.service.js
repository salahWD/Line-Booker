// Phone alerts for people waiting in a line:
//   • "approaching" — sent once, when the estimated wait drops to the customer's chosen lead
//     time (e.g. 15 min) OR when only a few people are left ahead (line.alertAheadThreshold).
//   • "your turn"   — sent when the ticket is called (and again on recall).
// Delivery: Firebase push to the customer's devices, SMS when push is unavailable/fails.
// Guests (no account) get push on the device they took the number with, never SMS.
import { transaction } from '../config/db.js';
import * as lineModel from '../models/line.model.js';
import * as ticketModel from '../models/ticket.model.js';
import * as notifications from './notification.service.js';
import * as estimate from './estimate.service.js';
import { orderedWaiting } from './queueOrder.service.js';
import { lineTimeline } from './timeline.service.js';
import { t } from '../locales/ar.js';
import { logger } from '../utils/logger.js';

const MAX_CHECKED = 60; // nobody further back than this is close to their turn

const trackingLink = (ticket) => notifications.absoluteUrl(`/t/${ticket.trackingToken}`);

/** Someone to tell: an account, a phone typed in by staff, or a guest device (push only). */
const reachable = (ticket) => Boolean(ticket.customerId || ticket.phone || ticket.deviceHash);

function aheadText(ahead) {
  if (ahead === 0) return t('ticket.aheadNone');
  if (ahead === 1) return t('ticket.aheadOne');
  return t('ticket.aheadCount', { count: ahead });
}

/** Looks at every waiting ticket of a line and sends due "approaching" alerts. */
export async function checkLine(lineId) {
  try {
    const found = await lineModel.findWithBranch(lineId);
    if (!found) return;
    const { line, branch } = found;
    if (!line.isActive || !line.isOpen || line.isPaused) return; // nobody moves while paused

    const ordered = await orderedWaiting(line, branch.timezone);
    if (!ordered.length) return;
    // Booked times are part of the projection, so a walk-in behind a booking is alerted later.
    const timeline = await lineTimeline(line, branch);

    for (const ticket of ordered.slice(0, MAX_CHECKED)) {
      if (ticket.approachAlertedAt || !reachable(ticket)) continue;
      const projected = timeline.forTicket(ticket.id);
      if (!projected) continue;
      const { ahead } = projected;
      const est = estimate.fromProjection(timeline.stats, projected, { timezone: branch.timezone });
      const lead = ticket.alertLeadMinutes ?? line.defaultAlertLeadMinutes;
      const due = ahead < line.alertAheadThreshold || est.lowMin <= lead;
      if (!due) continue;
      // A guest is reached by push only; wait until they turn it on rather than "send" to nobody.
      if (!ticket.customerId && !ticket.phone && !(await notifications.deviceHasPush(ticket.deviceHash))) continue;

      await transaction(async (tx) => {
        // Claiming inside the transaction guarantees the alert is sent only once.
        const claimed = await ticketModel.claimApproachAlert(ticket.id, tx);
        if (!claimed) return;
        await notifications.notifyCustomer(tx, {
          userId: ticket.customerId,
          deviceHash: ticket.deviceHash,
          phone: ticket.phone,
          kind: 'turn_approaching',
          title: t('sms.turnApproachingTitle'),
          body: notifications.message('turnApproaching', {
            code: ticket.displayCode,
            line: line.name,
            ahead: aheadText(ahead),
            minutes: est.lowMin,
            link: trackingLink(ticket),
          }),
          link: trackingLink(ticket),
          ticketId: ticket.id,
        });
      });
    }
  } catch (err) {
    logger.error(`Alert check failed for line ${lineId}`, err);
  }
}

/** Called inside the "call" transaction: tells the customer to come to the counter now. */
export async function sendYourTurn(tx, ticket, line) {
  if (!reachable(ticket)) return;
  await notifications.notifyCustomer(tx, {
    userId: ticket.customerId,
    deviceHash: ticket.deviceHash,
    phone: ticket.phone,
    kind: 'your_turn',
    title: t('sms.yourTurnTitle'),
    body: notifications.message('yourTurn', {
      code: ticket.displayCode,
      counter: ticket.counterLabel || t('client.serviceDesk'),
      line: line.name,
    }),
    link: trackingLink(ticket),
    ticketId: ticket.id,
  });
}

/** Every-minute sweep: estimates change over time even when nothing is clicked. */
export async function sweepAllLines() {
  const lines = await lineModel.listAllActive();
  const counts = await ticketModel.waitingCounts(lines.map((l) => l.line.id));
  for (const { line } of lines) if (counts[line.id]) await checkLine(line.id);
}
