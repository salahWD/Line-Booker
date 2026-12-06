// Shared enum values. The database enums (models/schema/enums.js) are built from these lists,
// so the allowed values live in exactly one place.

export const ROLES = ['platform_admin', 'business_owner', 'branch_operator', 'customer'];
export const STAFF_ROLES = ['platform_admin', 'business_owner', 'branch_operator'];

export const CURRENCIES = ['USD', 'LBP'];
export const FEE_TYPES = ['deposit', 'full'];
// Service prices and the platform fee are in US dollars.
export const SERVICE_CURRENCY = 'USD';

// ── Companies: what kind of place it is (search filter + profile). Labels: ar.js → categories ──
export const COMPANY_CATEGORIES = [
  'hospital', 'clinic', 'dental', 'lab', 'pharmacy', 'beauty', 'barber',
  'government', 'bank', 'telecom', 'car', 'education', 'restaurant', 'other',
];
export const MAX_PROFILE_PHOTOS = 12;

// ── Plans (businesses subscribe; the platform admin approves after checking the payment) ──
export const PLAN_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];

// Company links live at the site root (site.com/<slug>), so a slug must never shadow a page.
export const RESERVED_SLUGS = new Set([
  'admin', 'owner', 'operator', 'staff', 'login', 'logout', 'register', 'signup', 'welcome', 'me', 'book',
  'b', 't', 'join', 'lines', 'display', 'dev', 'internal', 'webhooks', 'healthz', 'vendor', 'fonts', 'css',
  'js', 'images', 'icons', 'push', 'plans', 'pricing', 'about', 'help', 'contact', 'terms', 'privacy',
  'search', 'api', 'uploads', 'static', 'assets', 'favicon.ico', 'robots.txt', 'manifest.webmanifest',
  'firebase-messaging-sw.js', 'www', 'mail', 'app', 'dawri', 'business', 'businesses', 'companies',
  'media', 'map', 'explore', 'services',
]);

// ── Live lines ────────────────────────────────────────
export const QUEUE_POLICIES = ['fifo', 'booked_first', 'interleave'];
export const TICKET_SOURCES = ['walk_in', 'appointment'];
export const PRIORITY_GROUPS = ['appointment', 'walk_in'];
export const TICKET_STATUSES = ['waiting', 'called', 'completed', 'skipped', 'cancelled', 'expired'];
export const ACTIVE_TICKET_STATUSES = ['waiting', 'called'];

// ── Appointments ──────────────────────────────────────
export const APPOINTMENT_STATUSES = ['held', 'confirmed', 'checked_in', 'completed', 'cancelled', 'no_show', 'expired'];
// Statuses that occupy a slot (count against capacity).
export const ACTIVE_APPOINTMENT_STATUSES = ['held', 'confirmed', 'checked_in'];
export const PAYMENT_STATUSES = ['not_required', 'unpaid', 'awaiting_verification', 'confirmed', 'rejected'];
export const SUBMISSION_STATUSES = ['pending', 'confirmed', 'rejected'];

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
  'ticket_created',
  'turn_approaching',
  'your_turn',
];
export const NOTIFICATION_STATUSES = ['queued', 'sending', 'sent', 'delivered', 'failed'];

// Upper bounds that keep bulk operations reasonable.
export const LIMITS = {
  slotGeneratorMaxDays: 92,
  bookingWindowDays: 60,
  listPageSize: 100,
};
