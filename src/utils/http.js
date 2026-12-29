// Request helpers.

/** True for fetch()/API calls that expect JSON instead of an HTML page. */
export function wantsJson(req) {
  return req.xhr || req.get('accept')?.includes('application/json') || req.is('application/json') === 'application/json';
}

/**
 * Lets this one page be shown in a frame of our own pages (the Whish frame of the pay page loads
 * /pay/done, and the local Whish stand-in). Every other page refuses frames (frame-ancestors 'none').
 */
export function allowSameOriginFrame(res) {
  const csp = res.getHeader('Content-Security-Policy');
  if (typeof csp === 'string') res.setHeader('Content-Security-Policy', csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
}

/** Same-site "back" URL from the Referer header (never redirects to another site). */
export function backUrl(req, fallback = '/') {
  const referer = req.get('referer');
  if (!referer) return fallback;
  try {
    const url = new URL(referer);
    if (url.host !== req.get('host')) return fallback;
    return url.pathname + url.search;
  } catch {
    return fallback;
  }
}

/** Only allow local paths for ?next= redirects. */
export function safeNext(next, fallback = '/') {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : fallback;
}

export const clientIp = (req) => req.ip;
