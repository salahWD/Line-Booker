import { Router } from 'express';
import * as c from '../controllers/misc.controller.js';

// DEVELOPMENT ONLY (returns 404 in production): inbox of mocked SMS / push messages, and the
// local stand-in for Whish's payment page.
export const devRoutes = Router();
devRoutes.get('/notifications', c.devInbox);
devRoutes.get('/notifications.json', c.devInboxJson);
devRoutes.get('/whish/:externalId', c.devWhishPage);
devRoutes.post('/whish/:externalId', c.devWhishSettle);
