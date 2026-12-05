// Guest identity: a random device key kept in an httpOnly cookie.
//
// Anyone can take a number without logging in. The first time, the browser gets a 256-bit
// random key in a cookie that page scripts cannot read; the database keeps only its SHA-256
// (`device_hash` on the ticket). Changing a guest ticket later (cancel, alert time, push)
// needs that key back. A ticket number or a user id could be typed by anyone, so neither is
// ever trusted from the browser; this key cannot be guessed.
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

const COOKIE = 'did';
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url
const MAX_AGE_MS = 365 * 24 * 3600_000;

export const deviceHashOf = (key) => createHash('sha256').update(key).digest('hex');

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** Sets req.deviceHash when the browser already holds a device key. */
export function loadDevice(req, res, next) {
  const key = readCookie(req, COOKIE);
  if (key && KEY_PATTERN.test(key)) req.deviceHash = deviceHashOf(key);
  next();
}

/** Gives the browser a device key if it has none (taking a number, enabling push). */
export function ensureDevice(req, res, next) {
  if (!req.deviceHash) {
    const key = randomBytes(32).toString('base64url');
    res.cookie(COOKIE, key, { httpOnly: true, sameSite: 'lax', secure: env.isProduction, maxAge: MAX_AGE_MS, path: '/' });
    req.deviceHash = deviceHashOf(key);
  }
  next();
}

/** Who is asking about a ticket: the logged-in user and/or the guest's device. */
export const viewerOf = (req) => ({ user: req.user ?? null, deviceHash: req.deviceHash ?? null });
