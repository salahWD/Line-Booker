import { Router } from 'express';
import { numericIdParams } from '../middleware/params.js';
import * as c from '../controllers/ticket.controller.js';
import { ensureDevice } from '../middleware/device.js';
import { joinLimiter, apiLimiter } from '../middleware/rateLimits.js';

export const ticketRoutes = numericIdParams(Router());

// Anyone may take a number (a guest is known by a device key); a line can require login.
ticketRoutes.post('/lines/:lineId/join', joinLimiter, ensureDevice, c.join);
ticketRoutes.get('/join/:token', c.onsitePage); // QR poster at the branch
ticketRoutes.post('/join/:token', joinLimiter, ensureDevice, c.onsiteJoin);

// Live tracker: anyone holding the secret link may watch; only the account or device that
// took the number may change the alert time or cancel (checked in line.service).
ticketRoutes.get('/t/:token', c.trackerPage);
ticketRoutes.get('/t/:token/state', apiLimiter, c.trackerState);
ticketRoutes.get('/t/:token/events', c.trackerEvents);
ticketRoutes.post('/t/:token/alert', apiLimiter, c.setAlert);
ticketRoutes.post('/t/:token/cancel', apiLimiter, c.cancel);
