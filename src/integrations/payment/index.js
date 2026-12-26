// Payment providers: how a booking is paid online (cash at the clinic needs none). Every provider has
//   id, label(), configured()
//   createPayment({ externalId, amount, currency, invoice, success/failure callback and redirect URLs })
//     → { url }  the page where the patient pays
//   paymentStatus({ externalId, currency }) → { status: 'success' | 'failed' | 'pending', raw, payerPhone }
// payment.service owns the rules (one row per attempt, confirm only on a 'success' status).
//
// whish = Whish Pay (sandbox, then live: WHISH_BASE_URL + credentials); mock = local stand-in
// (development only). PAYMENT_PROVIDER picks one (config/env.js).
import { env } from '../../config/env.js';
import { whishPaymentProvider } from './whish.provider.js';
import { mockPaymentProvider } from './mock.provider.js';

export { PaymentGatewayError } from './whish.provider.js';

const providers = { whish: whishPaymentProvider, mock: mockPaymentProvider };

export function getPaymentProvider() {
  return providers[env.paymentProvider];
}

export { mockPaymentProvider };
