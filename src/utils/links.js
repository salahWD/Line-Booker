// Public links of a business. Companies live at the site root: site.com/<company>.
// With a one-branch plan the company link IS the branch page; otherwise each branch has
// site.com/<company>/<branch>.
import { env } from '../config/env.js';

export const isSingleBranch = (business) => Number(business?.maxBranches ?? 0) <= 1;

export const companyPath = (business) => `/${business.slug}`;

export function branchPath(business, branch) {
  return isSingleBranch(business) ? companyPath(business) : `/${business.slug}/${branch.slug}`;
}

/** Absolute URL (for copy buttons, QR codes and SMS). */
export const absolute = (path) => new URL(path, env.APP_URL).toString();
