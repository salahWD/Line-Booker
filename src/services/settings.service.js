// Platform-wide settings: the platform's Whish Money link (online payments go there), the
// commission the company pays on each booking, and the default hold time. Only the platform admin can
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

// ── Prices (USD): the customer pays the price; the company pays the commission ──────────
// Amounts are DECIMAL strings; adding them in cents keeps floating point out of stored values.
const cents = (amount) => Math.round(Number(amount ?? 0) * 100);
const fromCents = (value) => (value / 100).toFixed(2);

/** The platform's commission on every booking, paid by the company (Admin → Settings). */
export async function platformFee() {
  const settings = await misc.getSettings();
  return settings?.platformFee ?? '0.50';
}

/**
 * A booking's money as '12.00' strings: { servicePrice, platformFee, total, companyShare }.
 * total = what the customer pays (the price alone). platformFee = the commission the company
 * pays the platform; companyShare = price − commission.
 */
export function priceOf(servicePrice, fee) {
  return {
    servicePrice: fromCents(cents(servicePrice)),
    platformFee: fromCents(cents(fee)),
    total: fromCents(cents(servicePrice)),
    companyShare: fromCents(cents(servicePrice) - cents(fee)),
  };
}

/** Minutes a slot is held while the customer pays (branch override → platform default). */
export async function holdMinutesFor(branch) {
  if (branch.holdMinutes) return branch.holdMinutes;
  const settings = await misc.getSettings();
  return settings.defaultHoldMinutes || 30;
}
