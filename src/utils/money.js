// Money formatting. Amounts are kept as strings from NUMERIC columns and only
// converted for display, so no floating-point rounding sneaks into stored values.

export function formatMoney(amount, currency) {
  const value = Number(amount ?? 0);
  const decimals = currency === 'LBP' ? 0 : Number.isInteger(value) ? 0 : 2;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return currency === 'USD' ? `$${formatted}` : `${formatted} ل.ل`;
}

/**
 * An amount for use inside an Arabic sentence. Bidi isolates (LRI … PDI) keep "$11" in that
 * order; without them the right-to-left text around it shows "11$".
 */
export function moneyInText(amount, currency) {
  return `⁦${formatMoney(amount, currency)}⁩`;
}

export function isFree(amount) {
  return Number(amount ?? 0) <= 0;
}
