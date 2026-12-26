// Whish Pay, Whish Money's merchant gateway: the patient pays on Whish's own page (Whish app or
// account + OTP), then Whish calls our callback and sends the browser back to the site.
//
// Whish has no public API documentation. This follows the merchant API as two independent
// integrations use it (an unofficial Whish Pay SDK and a project built on an older Whish spec), and
// must be checked against the documents Whish gives with the merchant credentials:
//   POST {base}/payment/whish            create a payment → data.collectUrl (Whish's payment page)
//   POST {base}/payment/collect/status   { currency, externalId } → data.collectStatus
//   headers: channel, secret, websiteUrl (the credentials), JSON body and answer
//   answer: { status: true|false, code, dialog: { title, message }, data }
// Rules from those integrations: callback and redirect URLs must be public (Whish refuses localhost),
// a callback is sent once and never for an expired link, a link allows one try and expires after a
// few minutes. So a callback or a redirect is only a reason to ask the status API, never proof.
import { env } from '../../config/env.js';

export class PaymentGatewayError extends Error {
  constructor(message, { code = null, status = null } = {}) {
    super(message);
    this.name = 'PaymentGatewayError';
    this.code = code;
    this.httpStatus = status;
  }
}

const STATUSES = { success: 'success', failed: 'failed', pending: 'pending' };

async function call(path, body) {
  if (!env.WHISH_CHANNEL || !env.WHISH_SECRET) throw new PaymentGatewayError('Whish Pay is not configured (WHISH_CHANNEL / WHISH_SECRET).', { code: 'not_configured' });
  let res;
  try {
    res = await fetch(`${env.WHISH_BASE_URL.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': `Dawri/1.0 (+${env.whishWebsiteUrl})`,
        channel: env.WHISH_CHANNEL,
        secret: env.WHISH_SECRET,
        websiteUrl: env.whishWebsiteUrl,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(env.WHISH_TIMEOUT_MS),
    });
  } catch (err) {
    throw new PaymentGatewayError(`Whish could not be reached: ${err.name === 'TimeoutError' ? 'timeout' : err.message}`, { code: 'unreachable' });
  }
  const text = await res.text();
  let answer = null;
  try {
    answer = text ? JSON.parse(text) : null;
  } catch {
    throw new PaymentGatewayError(`Whish answered HTTP ${res.status} without JSON`, { status: res.status, code: 'bad_answer' });
  }
  if (!res.ok || answer?.status !== true) {
    const message = answer?.dialog?.message || answer?.code || `HTTP ${res.status}`;
    throw new PaymentGatewayError(`Whish refused: ${message}`, { status: res.status, code: answer?.code ?? null });
  }
  return answer.data ?? answer.extra ?? null;
}

export const whishPaymentProvider = {
  id: 'whish',
  label: () => (/sandbox|sbx/.test(env.WHISH_BASE_URL) ? 'Whish Pay (sandbox)' : 'Whish Pay'),
  configured: () => Boolean(env.WHISH_CHANNEL && env.WHISH_SECRET),

  /** Creates the payment at Whish; returns the page where the patient pays. */
  async createPayment({ externalId, amount, currency, invoice, successCallbackUrl, failureCallbackUrl, successRedirectUrl, failureRedirectUrl }) {
    const data = await call('/payment/whish', {
      amount: Number(amount),
      currency,
      invoice,
      externalId,
      successCallbackUrl,
      failureCallbackUrl,
      successRedirectUrl,
      failureRedirectUrl,
    });
    const url = data?.collectUrl;
    // The same externalId sent twice answers without data (an id is never reused on purpose).
    if (!url || !/^https:\/\//.test(url)) throw new PaymentGatewayError('Whish returned no payment page (collectUrl).', { code: 'no_collect_url' });
    return { url };
  },

  /** Asks Whish what happened: { status: 'success' | 'failed' | 'pending', raw, payerPhone }. */
  async paymentStatus({ externalId, currency }) {
    const data = await call('/payment/collect/status', { currency, externalId });
    const raw = String(data?.collectStatus ?? '').toLowerCase();
    return { status: STATUSES[raw] ?? 'pending', raw: raw || null, payerPhone: data?.payerPhoneNumber ? String(data.payerPhoneNumber) : null };
  },
};
