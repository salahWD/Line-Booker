// Development inbox (mock SMS/push), the local Whish stand-in, and provider webhooks.
import { env } from '../config/env.js';
import { readDevInbox } from '../integrations/dev-inbox.js';
import { twilioSmsProvider } from '../integrations/sms/twilio.provider.js';
import * as notifications from '../services/notification.service.js';
import * as payments from '../services/payment.service.js';
import { getPaymentProvider } from '../integrations/payment/index.js';
import { formatMoney } from '../utils/money.js';
import { logger } from '../utils/logger.js';
import { notFound } from '../utils/errors.js';
import { allowSameOriginFrame } from '../utils/http.js';
import { tick } from '../jobs/index.js';
import { t } from '../locales/index.js';

/** DEVELOPMENT ONLY, and only while SMS is mocked: the messages the mock providers "sent" (OTP codes). */
const devInboxOpen = () => !env.isProduction && env.SMS_PROVIDER === 'mock';

export function devInbox(req, res) {
  if (!devInboxOpen()) throw notFound();
  res.render('pages/dev/notifications', { title: t('dev.title'), messages: readDevInbox() });
}

export function devInboxJson(req, res) {
  if (!devInboxOpen()) throw notFound();
  res.json({ messages: readDevInbox().slice(0, 20) });
}

/**
 * Whish Pay callback (GET, server to server, sent once): ?ref=<externalId>&token=<hmac>. It only
 * makes us ask Whish's status API; the answer decides. Always a short answer, no details.
 */
export async function whishCallback(req, res) {
  const ref = req.query.ref ?? req.body?.ref;
  try {
    await payments.handleCallback(ref, req.query.token);
  } catch (err) {
    if (err.status === 404) return res.status(404).type('text').send('unknown');
    logger.error(`Whish callback for ${ref} failed`, err);
    return res.status(500).type('text').send('error');
  }
  res.type('text').send('OK');
}

/** DEVELOPMENT ONLY: the local stand-in for Whish's payment page (PAYMENT_PROVIDER=mock). */
export function devWhishPage(req, res) {
  const provider = getPaymentProvider();
  if (env.isProduction || provider.id !== 'mock') throw notFound();
  const payment = provider.find(req.params.externalId);
  if (!payment) throw notFound();
  allowSameOriginFrame(res); // shown inside the pay page's frame, like Whish's page
  res.render('pages/dev/whish', { layout: 'layouts/frame', title: t('dev.whishTitle'), payment, amount: formatMoney(payment.amount, payment.currency), externalId: req.params.externalId });
}

export function devWhishSettle(req, res) {
  const provider = getPaymentProvider();
  if (env.isProduction || provider.id !== 'mock') throw notFound();
  const urls = provider.settle(req.params.externalId, req.body?.outcome === 'success' ? 'success' : 'failure');
  if (!urls) throw notFound();
  // Like Whish: one server-to-server callback (not awaited), then the browser goes back to the site.
  fetch(urls.callbackUrl).catch(() => {});
  res.redirect(303, urls.redirectUrl);
}

/** Twilio delivery-status callback. Authenticated with ?secret=SMS_WEBHOOK_SECRET. */
export async function twilioStatus(req, res) {
  if (req.query.secret !== env.SMS_WEBHOOK_SECRET) return res.status(403).end();
  const { MessageSid, MessageStatus, ErrorCode } = req.body ?? {};
  if (MessageSid) {
    await notifications.recordDeliveryStatus(MessageSid, twilioSmsProvider.mapStatus(MessageStatus), ErrorCode ? `Twilio error ${ErrorCode}` : null);
  }
  res.status(204).end();
}

/**
 * Runs the background jobs that are due. Meant for a hosting cron job, e.g. every minute:
 *   curl -s "https://your-domain/internal/tick?key=CRON_SECRET"
 */
export async function cronTick(req, res) {
  if (!env.CRON_SECRET || req.query.key !== env.CRON_SECRET) return res.status(403).end();
  const ran = await tick();
  res.json({ ok: true, ran });
}
