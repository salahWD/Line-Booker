// Public links of a company. Companies live at the site root: site.com/<company>.
import { env } from '../config/env.js';

export const companyPath = (business) => `/${business.slug}`;

/** Absolute URL (for copy buttons, QR codes and SMS). */
export const absolute = (path) => new URL(path, env.APP_URL).toString();
