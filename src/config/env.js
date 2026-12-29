// Loads .env and validates every setting once at startup, so the rest of the code
// can import `env` and trust its types. A bad or missing value stops the app early.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Real environment variables always win, then the private settings file, then .env in the app folder.
// The private file lives outside the app folder so it survives redeploys (Hostinger builds each deploy
// into a fresh folder): ENV_FILE (an absolute path), else ~/dawri/.env when it exists.
// Hostinger also adds every key of .env.example as an empty variable: an empty one counts as not set,
// or it would win over the file.
for (const key of Object.keys(process.env)) if (process.env[key] === '') delete process.env[key];
const privateFile = process.env.ENV_FILE || path.join(os.homedir(), 'dawri', '.env');
if (fs.existsSync(privateFile)) dotenv.config({ path: privateFile, quiet: true });
dotenv.config({ quiet: true });

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => v === true || v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  APP_NAME: z.string().default('دوري'),
  APP_URL: z.string().url().default('http://localhost:3000'),
  TRUST_PROXY: z.coerce.number().int().default(0),

  // mysql://user:password@host:3306/database
  DATABASE_URL: z.string().startsWith('mysql://', 'DATABASE_URL must start with mysql://'),
  DB_POOL_SIZE: z.coerce.number().int().min(1).default(10),
  // Apply pending database migrations when the server starts (handy on hosts without SSH).
  RUN_MIGRATIONS: bool.default(false),

  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  OTP_SECRET: z.string().min(32, 'OTP_SECRET must be at least 32 characters'),

  RUN_JOBS: bool.default(true),
  // Secret for GET /internal/tick?key=… so a hosting cron job can run the background jobs.
  CRON_SECRET: z.string().default(''),
  // The one reminder customers get: this many minutes before their booked time.
  REMINDER_MINUTES_BEFORE: z.coerce.number().int().min(1).max(240).default(15),

  // Map tiles for the search map and company locations ({s} {z} {x} {y} placeholders, Leaflet style).
  // OpenStreetMap's tiles are fine for light use; switch to a paid provider before heavy traffic.
  MAP_TILE_URL: z.string().default('https://tile.openstreetmap.org/{z}/{x}/{y}.png'),
  MAP_ATTRIBUTION: z.string().default('© OpenStreetMap'),
  // Google Maps instead of OpenStreetMap (client feedback round 2). A browser key: restrict it to the
  // site's address and the Maps JavaScript API in the Google Cloud console. Empty = OpenStreetMap.
  GOOGLE_MAPS_API_KEY: z.string().trim().default(''),

  DEFAULT_TIMEZONE: z.string().default('Asia/Beirut'),
  DEFAULT_PHONE_COUNTRY: z.string().length(2).default('LB'),

  OTP_TTL_SECONDS: z.coerce.number().int().min(60).default(300),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).default(60),
  OTP_MAX_PER_HOUR: z.coerce.number().int().min(1).default(5),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),

  // twilio = real SMS (TWILIO_* below); mock = nothing is sent, codes appear on /dev/notifications
  // (development only). Empty: twilio when TWILIO_ACCOUNT_SID is set, otherwise mock.
  SMS_PROVIDER: z.enum(['mock', 'twilio', '']).default(''),
  // How bookings are paid online (src/integrations/payment):
  //   whish = the Whish Pay gateway (WHISH_* below; sandbox first, then the live API)
  //   mock  = a local stand-in for Whish (development only: pay or fail on a page of this site)
  // Empty: whish when WHISH_CHANNEL is set, otherwise mock (development) / whish (production).
  // 'manual' (the removed manual transfer) is still in older settings files: it means "choose".
  PAYMENT_PROVIDER: z.enum(['whish', 'mock', 'manual', '']).default('')
    .transform((v) => (v === 'manual' ? '' : v)),
  // Whish Pay, from Whish's merchant onboarding. The sandbox address is the default; set the live
  // one (and live credentials) to take real payments. The secret never leaves the server.
  // Sandbox address as used by community integrations (confirm it in Whish's onboarding documents;
  // an older Whish spec used https://lb.sandbox.whish.money/itel-service/api).
  WHISH_BASE_URL: z.string().url().default('https://partner.api.sbx.whish.money/itel-service/api'),
  WHISH_CHANNEL: z.string().trim().default(''),
  WHISH_SECRET: z.string().trim().default(''),
  // The website registered with Whish for these credentials (defaults to APP_URL).
  WHISH_WEBSITE_URL: z.string().trim().default(''),
  // Where Whish's payment page may be shown in the pay page's frame (Content-Security-Policy
  // frame-src). Empty: the gateway's own site and whish.money. Comma-separated https origins.
  WHISH_FRAME_ORIGINS: z.string().optional().default(''),
  WHISH_TIMEOUT_MS: z.coerce.number().int().min(2000).max(60000).default(15000),
  TWILIO_ACCOUNT_SID: z.string().optional().default(''),
  TWILIO_AUTH_TOKEN: z.string().optional().default(''),
  TWILIO_FROM: z.string().optional().default(''),
  SMS_WEBHOOK_SECRET: z.string().default('change-me'),

  FIREBASE_PROJECT_ID: z.string().optional().default(''),
  FIREBASE_CLIENT_EMAIL: z.string().optional().default(''),
  FIREBASE_PRIVATE_KEY: z.string().optional().default(''),
  FIREBASE_WEB_API_KEY: z.string().optional().default(''),
  FIREBASE_WEB_AUTH_DOMAIN: z.string().optional().default(''),
  FIREBASE_WEB_MESSAGING_SENDER_ID: z.string().optional().default(''),
  FIREBASE_WEB_APP_ID: z.string().optional().default(''),
  FIREBASE_WEB_VAPID_KEY: z.string().optional().default(''),
  FIREBASE_WEB_SDK_VERSION: z.string().default('10.14.1'),

  UPLOAD_DIR: z.string().default('uploads'),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(20).default(5),
});

/** https://{s}.tile.example.com/{z}/… → ['https://*.tile.example.com'] for the CSP. */
function tileOrigins(template) {
  try {
    const url = new URL(template.replaceAll('{s}', 'a').replace(/\{[a-z]+\}/g, '0'));
    const host = template.includes('{s}') ? url.host.replace(/^a\./, '*.') : url.host;
    return [`${url.protocol}//${host}`];
  } catch {
    return [];
  }
}

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment configuration:');
  for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  console.error('Copy .env.example to .env and fill in the values.');
  process.exit(1);
}

const isProduction = parsed.data.NODE_ENV === 'production';
const paymentProvider = parsed.data.PAYMENT_PROVIDER || (parsed.data.WHISH_CHANNEL || isProduction ? 'whish' : 'mock');
if (paymentProvider === 'mock' && isProduction) {
  console.error('❌ PAYMENT_PROVIDER=mock is for development only: set the WHISH_* values.');
  process.exit(1);
}

const twilio = parsed.data;
const smsProvider = parsed.data.SMS_PROVIDER || (twilio.TWILIO_ACCOUNT_SID ? 'twilio' : 'mock');
if (smsProvider === 'twilio' && !(twilio.TWILIO_ACCOUNT_SID && twilio.TWILIO_AUTH_TOKEN && twilio.TWILIO_FROM)) {
  console.error('⚠️  SMS_PROVIDER=twilio needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM: no SMS can be sent.');
}

function frameOrigins(list, baseUrl) {
  const given = list.split(',').map((s) => s.trim()).filter((s) => /^https:\/\/[a-z0-9.*-]+(:\d+)?$/i.test(s));
  if (given.length) return given;
  const origins = new Set(['https://whish.money', 'https://*.whish.money']);
  try { origins.add(new URL(baseUrl).origin); } catch { /* default only */ }
  return [...origins];
}

export const env = {
  ...parsed.data,
  SMS_PROVIDER: smsProvider,
  isProduction,
  paymentProvider,
  whishWebsiteUrl: parsed.data.WHISH_WEBSITE_URL || parsed.data.APP_URL,
  whishFrameOrigins: frameOrigins(parsed.data.WHISH_FRAME_ORIGINS, parsed.data.WHISH_BASE_URL),
  // Origin(s) of the map tiles, allowed as images by the Content-Security-Policy.
  mapTileOrigins: tileOrigins(parsed.data.MAP_TILE_URL),
  // Real FCM when its server credentials are present. Without them: the dev mock while SMS is mocked
  // too; with real SMS, no push at all, so every alert goes by SMS (a mock "delivery" would swallow it).
  pushProvider: parsed.data.FIREBASE_PROJECT_ID ? 'fcm' : smsProvider === 'mock' ? 'mock' : 'none',
};
