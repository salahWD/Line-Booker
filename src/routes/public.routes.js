import { Router } from 'express';
import * as c from '../controllers/public.controller.js';
import * as push from '../controllers/push.controller.js';
import { apiLimiter } from '../middleware/rateLimits.js';

export const publicRoutes = Router();

publicRoutes.get('/', c.home); // search engine + map
publicRoutes.get('/business', c.business); // for companies: the service, plans, sign up
publicRoutes.get('/b/:slug', c.branchPage);
publicRoutes.get('/b/:slug/state', apiLimiter, c.branchState);
publicRoutes.get('/b/:slug/events', c.branchEvents);

// Must be served from the site root so it can receive push notifications for every page.
publicRoutes.get('/firebase-messaging-sw.js', push.serviceWorker);

// Company links (site.com/<company>; old site.com/<company>/<branch> links redirect to it).
// Mounted after every other router: a reserved or unknown name falls through to the 404 page.
export const companyRoutes = Router();
companyRoutes.get('/:companySlug', c.company);
companyRoutes.get('/:companySlug/:branchSlug', c.companyBranch);
