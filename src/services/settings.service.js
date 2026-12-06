// Platform-wide settings: the platform's Whish Money link (every booking is paid there), the
// platform fee added to each booking, and the default hold time. Only the platform admin can
// change them.
import { transaction } from '../config/db.js';
import * as misc from '../models/misc.model.js';
import * as audit from './audit.service.js';
import { assertPlatformAdmin } from './access.service.js';

export async function getSettings() {
  return misc.getSettings();
}

export async function updateSettings(admin, data, ip) {
  assertPlatformAdmin(admin);
  return transaction(async (tx) => {
    const before = await misc.getSettings(tx);
    const saved = await misc.saveSettings({ ...data, updatedById: admin.id }, tx);
    const changes = audit.diff(before, data);
    await audit.log(tx, { actor: admin, action: 'platform.settings.update', entityType: 'platform_settings', entityId: 1, ...changes, ip });
    return saved;
  });
}

// ── Prices: service price + the platform fee, both in USD ──────────
// Amounts are DECIMAL strings; adding them in cents keeps floating point out of stored values.
const cents = (amount) => Math.round(Number(amount ?? 0) * 100);
const fromCents = (value) => (value / 100).toFixed(2);

/** The platform's fee added to every booking (Admin → Settings). */
export async function platformFee() {
  const settings = await misc.getSettings();
  return settings?.platformFee ?? '1.00';
}

/** What a customer pays for a service: { servicePrice, platformFee, total } as '12.00' strings. */
export function priceOf(servicePrice, fee) {
  return { servicePrice: fromCents(cents(servicePrice)), platformFee: fromCents(cents(fee)), total: fromCents(cents(servicePrice) + cents(fee)) };
}

/** Minutes a slot is held while the customer pays (branch override → platform default). */
export async function holdMinutesFor(branch) {
  if (branch.holdMinutes) return branch.holdMinutes;
  const settings = await misc.getSettings();
  return settings.defaultHoldMinutes || 30;
}
