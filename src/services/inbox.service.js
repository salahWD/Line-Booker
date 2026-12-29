// The patient's notifications inbox (the tab bar's "Notifications"): the messages the site sent
// them (confirmations, offers, reminders…), read back from the notification outbox. Login codes
// never show. When a push failed and the same message went again by SMS, only one copy is listed.
import { env } from '../config/env.js';
import * as notificationModel from '../models/notification.model.js';
import * as userModel from '../models/user.model.js';

/** Same message twice (push, then its SMS fallback) within this window: list it once. */
const FALLBACK_WINDOW_MS = 30 * 60_000;

function withoutFallbacks(rows) {
  const pushes = rows.filter((r) => r.channel === 'push');
  return rows.filter(
    (r) =>
      r.channel !== 'sms' ||
      !pushes.some(
        (p) =>
          p.kind === r.kind &&
          p.appointmentId === r.appointmentId &&
          new Date(r.createdAt) - new Date(p.createdAt) >= 0 &&
          new Date(r.createdAt) - new Date(p.createdAt) < FALLBACK_WINDOW_MS,
      ),
  );
}

/** Where an item leads: its booking, else the site path in its link or at the end of its SMS text (never another site). */
function hrefOf(row) {
  if (row.reference) return `/me/appointments/${row.reference}`;
  const link = String(row.link || String(row.body ?? '').match(/https?:\/\/\S+/)?.[0] || '');
  if (link.startsWith(env.APP_URL)) return link.slice(env.APP_URL.length) || '/';
  return link.startsWith('/') && !link.startsWith('//') ? link : null;
}

/** The inbox, newest first, each with `isNew` (after the last visit). */
export async function list(user) {
  const rows = withoutFallbacks(await notificationModel.inbox(user.id));
  const seen = user.notificationsSeenAt ? new Date(user.notificationsSeenAt) : null;
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    // SMS texts end with the link; the item itself is the link here.
    text: String(r.body ?? '').replace(/\s*https?:\/\/\S+/g, '').trim(),
    href: hrefOf(r),
    createdAt: r.createdAt,
    isNew: !seen || new Date(r.createdAt) > seen,
  }));
}

/** How many came after the last visit (the tab bar's badge; capped by the query's limit). */
export async function unreadCount(user) {
  const rows = await notificationModel.inbox(user.id, { limit: 30, since: user.notificationsSeenAt ?? null });
  return withoutFallbacks(rows).length;
}

export async function markSeen(user) {
  await userModel.update(user.id, { notificationsSeenAt: new Date() });
}
