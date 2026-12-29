// Shared enum values. The database enums (models/schema/enums.js) are built from these lists,
// so the allowed values live in exactly one place.

export const ROLES = ['platform_admin', 'business_owner', 'customer'];

// Interface languages (src/locales). The first one is the default.
export const LANGUAGES = ['ar', 'en'];
export const STAFF_ROLES = ['platform_admin', 'business_owner'];

export const CURRENCIES = ['USD', 'LBP'];
export const FEE_TYPES = ['deposit', 'full'];
// Service prices and the platform fee are in US dollars.
export const SERVICE_CURRENCY = 'USD';

// ── Companies: what kind of place it is (search filter + profile). Labels: ar.js → categories ──
// Healthcare first: the app is built for clinics and medical centers.
export const COMPANY_CATEGORIES = [
  'hospital', 'medical_center', 'clinic', 'dental', 'lab', 'radiology', 'physiotherapy',
  'eye', 'dermatology', 'mental_health', 'nutrition', 'beauty', 'other',
];
export const MAX_PROFILE_PHOTOS = 12;

// Company links live at the site root (site.com/<slug>), so a slug must never shadow a page.
export const RESERVED_SLUGS = new Set([
  'admin', 'owner', 'operator', 'staff', 'login', 'logout', 'register', 'signup', 'welcome', 'me', 'book',
  'b', 't', 'join', 'lines', 'display', 'dev', 'internal', 'webhooks', 'healthz', 'vendor', 'fonts', 'css',
  'js', 'images', 'icons', 'push', 'plans', 'pricing', 'about', 'help', 'contact', 'terms', 'privacy',
  'search', 'api', 'uploads', 'static', 'assets', 'favicon.ico', 'robots.txt', 'manifest.webmanifest',
  'firebase-messaging-sw.js', 'www', 'mail', 'app', 'dawri', 'business', 'businesses', 'companies',
  'media', 'map', 'explore', 'services', 'lang', 'offers', 'procedures', 'en', 'ar', 'pay',
]);

// ── Appointments ──────────────────────────────────────
// held: time reserved, the customer is choosing how to pay (or the transfer is being checked).
// pending: paid online (checked by the admin) or paying cash at the clinic; waits for the clinic to accept.
export const APPOINTMENT_STATUSES = ['held', 'pending', 'confirmed', 'completed', 'cancelled', 'no_show', 'expired'];
// Statuses that occupy a slot (count against capacity).
export const ACTIVE_APPOINTMENT_STATUSES = ['held', 'pending', 'confirmed'];
// online: a Whish transfer to the platform, checked by the platform admin. cash: paid at the clinic.
export const PAYMENT_METHODS = ['online', 'cash'];
// refund_due: a paid booking was cancelled, the platform owes the customer the whole amount.
// refunded:   the admin sent it back (Whish transfer number recorded on the appointment).
// at_clinic:  the customer pays cash at the clinic (nothing for the platform to check).
export const PAYMENT_STATUSES = ['not_required', 'unpaid', 'awaiting_verification', 'confirmed', 'rejected', 'refund_due', 'refunded', 'at_clinic'];
// One attempt to pay a booking through the gateway (Whish Pay). pending until Whish's status API
// says success or failed (a Whish payment link expires a few minutes after it is created).
export const PAYMENT_ATTEMPT_STATUSES = ['pending', 'success', 'failed'];
// A Whish payment link allows one try and expires after about 5 minutes: a new try (or cash) is
// allowed only once the previous link is surely dead.
export const PAYMENT_LINK_TTL_MS = 7 * 60_000;

// consultation: public, customers book it themselves (the diagnostic visit).
// procedure:    private to the company; the doctor offers it to a patient after a visit.
export const SERVICE_KINDS = ['consultation', 'procedure'];
// A procedure the doctor sets for a patient after their visit (offer.service.js).
export const OFFER_STATUSES = ['proposed', 'accepted', 'declined', 'withdrawn'];
// A paid booking is changed or cancelled only with the company's approval (change-request.service.js).
export const CHANGE_REQUEST_TYPES = ['cancel', 'reschedule'];
export const CHANGE_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn', 'expired'];

// ── Notes & notifications ─────────────────────────────
export const NOTE_KINDS = ['customer', 'internal', 'shared'];
export const NOTIFICATION_CHANNELS = ['sms', 'push'];
export const NOTIFICATION_KINDS = [
  'otp',
  'hold_created',
  'appointment_confirmed',
  'payment_submitted',
  'payment_rejected',
  'hold_expired',
  'appointment_cancelled',
  'reminder',
  'offer_created',
  'change_decided',
  'refund_sent',
  'appointment_pending',
];
export const NOTIFICATION_STATUSES = ['queued', 'sending', 'sent', 'delivered', 'failed'];

// Upper bounds that keep bulk operations reasonable.
export const LIMITS = {
  slotGeneratorMaxDays: 92,
  bookingWindowDays: 60,
  listPageSize: 100,
};
