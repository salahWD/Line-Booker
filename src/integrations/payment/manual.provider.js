// Manual payment, the placeholder until a payment gateway is connected: the customer sends the
// amount to the platform's Whish Money account (link + QR code, shown exactly as the admin saved
// them: no parameters are added and the amount is never assumed to be pre-filled), then enters
// the transfer number. The platform admin checks the account and approves or rejects the booking.
import QRCode from 'qrcode';

export const manualPaymentProvider = {
  id: 'manual',

  /** What the pay step shows: the Whish link, its QR code and the admin's extra instructions. */
  async checkout({ settings }) {
    const url = settings.whishPaymentUrl || null;
    return {
      kind: 'manual',
      url,
      qrSvg: url ? await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null,
      instructions: settings.paymentInstructions || null,
    };
  },
};
