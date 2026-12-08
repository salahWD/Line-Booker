// Firebase push: the service worker script and device token registration.
import { env } from '../config/env.js';
import * as notifications from '../services/notification.service.js';
import { firebaseWebConfig } from '../integrations/push/index.js';
import { parse } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import { randomToken } from '../utils/codes.js';

/**
 * Service worker served at the site root (it must control "/" to receive pushes).
 * With real FCM it loads the Firebase compat SDK, which shows reminders while the site is closed;
 * in mock mode it is empty.
 */
export function serviceWorker(req, res) {
  const config = firebaseWebConfig();
  const v = env.FIREBASE_WEB_SDK_VERSION;
  const firebasePart = config
    ? `
importScripts('https://www.gstatic.com/firebasejs/${v}/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/${v}/firebase-messaging-compat.js');
firebase.initializeApp(${JSON.stringify(config)});
// Notifications with a "notification" payload are shown by Firebase automatically.
firebase.messaging();`
    : '// Push provider is in development mock mode — no Firebase SDK loaded.';

  // Firebase shows the notifications and opens their links (fcmOptions.link) on click.
  res.type('application/javascript').set('Cache-Control', 'no-cache').send(`${firebasePart}
`);
}

/** Stores the browser's FCM token for the logged-in customer (reminders, confirmations). */
export async function register(req, res) {
  const { token } = parse(v.pushToken, req.body);
  await notifications.registerPushToken(req.user.id, token, req.get('user-agent'));
  res.json({ ok: true });
}

/** Mock mode: register a fake token so the push → SMS fallback logic can be exercised locally. */
export async function registerMock(req, res) {
  if (env.pushProvider !== 'mock') return res.status(404).json({ error: { message: 'not available' } });
  await notifications.registerPushToken(req.user.id, `mock-device-${randomToken(12)}`, req.get('user-agent'));
  res.json({ ok: true, mock: true });
}
