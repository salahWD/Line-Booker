// Payment providers: how the customer pays at the last step of a booking. Every provider has
//   id                    its name in PAYMENT_PROVIDER
//   checkout(context)  →  Promise<object> describing the pay step:
//     { kind: 'manual', … }     the customer sends the money, the platform admin approves
//     { kind: 'redirect', url } (a gateway) the customer pays on the gateway's checkout page
//
// Whish Pay (Whish Money's merchant gateway: hosted checkout + payment status check) needs
// merchant credentials and API documentation that Whish gives to merchants on sign-up. Until
// the platform has them, every booking is paid by a Whish transfer that the admin approves.
// To connect a gateway: add xxx.provider.js whose checkout() returns { kind: 'redirect', url },
// add a return/callback route that verifies the payment with the gateway and then confirms the
// booking, and register the provider below and in PAYMENT_PROVIDER (config/env.js).
import { env } from '../../config/env.js';
import { manualPaymentProvider } from './manual.provider.js';

const providers = { manual: manualPaymentProvider };

export function getPaymentProvider() {
  return providers[env.PAYMENT_PROVIDER] ?? manualPaymentProvider;
}
