// A stand-in for Whish Pay in development (refused in production by config/env.js): the "payment
// page" is /dev/whish/<externalId> on this site, with "pay" and "fail" buttons. It behaves like the
// gateway: the outcome is known only through paymentStatus(), and the page then calls the callback
// once and sends the browser to the redirect URL. Payments live in memory (lost on restart).
import { env } from '../../config/env.js';

const payments = new Map(); // externalId → { amount, currency, invoice, urls…, status }

export const mockPaymentProvider = {
  id: 'mock',
  label: () => 'Whish (local test mode)',
  configured: () => true,

  async createPayment(request) {
    payments.set(String(request.externalId), { ...request, status: 'pending' });
    return { url: `${env.APP_URL.replace(/\/$/, '')}/dev/whish/${request.externalId}` };
  },

  async paymentStatus({ externalId }) {
    const found = payments.get(String(externalId));
    return { status: found?.status ?? 'pending', raw: found?.status ?? null, payerPhone: found?.status === 'success' ? '96170000000' : null };
  },

  // ── Used by the test page (/dev/whish) and the critical-flow checks ──
  find: (externalId) => payments.get(String(externalId)) ?? null,

  /** The patient paid (or failed) on the "Whish page": returns the callback and redirect URLs. */
  settle(externalId, outcome) {
    const found = payments.get(String(externalId));
    if (!found || found.status !== 'pending') return null;
    found.status = outcome === 'success' ? 'success' : 'failed';
    return {
      callbackUrl: found.status === 'success' ? found.successCallbackUrl : found.failureCallbackUrl,
      redirectUrl: found.status === 'success' ? found.successRedirectUrl : found.failureRedirectUrl,
    };
  },
};
