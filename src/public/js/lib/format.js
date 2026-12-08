// Small display helpers for browser scripts.

/** mm:ss countdown text. */
export function countdownText(ms) {
  if (ms <= 0) return '00:00';
  const total = Math.floor(ms / 1000);
  const minutes = String(Math.floor(total / 60)).padStart(2, '0');
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}
