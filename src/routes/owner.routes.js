import { Router } from 'express';
import { numericIdParams } from '../middleware/params.js';
import * as c from '../controllers/owner.controller.js';
import * as p from '../controllers/ownerPlan.controller.js';
import { requireRole, requireLivePlan } from '../middleware/auth.js';
import { paymentProofUpload } from '../middleware/upload.js';
import { imageUpload } from '../middleware/media.js';
import { uploadLimiter } from '../middleware/rateLimits.js';

export const ownerRoutes = numericIdParams(Router());
ownerRoutes.use(requireRole('business_owner'));

// Plan: choose → pay → wait for the platform admin. Reachable before the plan is active.
ownerRoutes.get('/plan', p.planPage);
ownerRoutes.get('/plan/:planId/pay', p.payPage);
ownerRoutes.post('/plan/:planId/pay', uploadLimiter, paymentProofUpload, p.submitPayment);
ownerRoutes.post('/plan/requests/:id/cancel', p.cancelRequest);
ownerRoutes.get('/plan/requests/:id/proof', p.proof);

// Everything below needs an approved, unexpired plan.
ownerRoutes.use(requireLivePlan);
ownerRoutes.get('/', c.dashboard);

// The company profile = its public page site.com/<company> (details, location, logo, photos)
ownerRoutes.get('/profile', c.profilePage);
ownerRoutes.post('/profile', c.saveProfile);
ownerRoutes.post('/profile/logo', uploadLimiter, imageUpload('image', 1), c.uploadImage('logo'));
ownerRoutes.post('/profile/cover', uploadLimiter, imageUpload('image', 1), c.uploadImage('cover'));
ownerRoutes.post('/profile/logo/remove', c.removeImage('logo'));
ownerRoutes.post('/profile/cover/remove', c.removeImage('cover'));
ownerRoutes.post('/profile/photos', uploadLimiter, imageUpload('photos', 6), c.uploadPhotos);
ownerRoutes.post('/profile/photos/:photoId/delete', c.deletePhoto);
ownerRoutes.get('/company', (req, res) => res.redirect(301, '/owner/profile')); // old link

// Opening hours, holidays, booking rules, waiting-room display
ownerRoutes.get('/settings', c.settingsPage);
ownerRoutes.post('/settings', c.saveSettings);
ownerRoutes.post('/settings/hours', c.saveHours);
ownerRoutes.post('/settings/holidays', c.addHoliday);
ownerRoutes.post('/settings/holidays/:holidayId/delete', c.removeHoliday);
ownerRoutes.post('/settings/display-token', c.regenerateDisplay);

// Services (what customers book, with a price)
ownerRoutes.get('/services', c.services);
ownerRoutes.get('/services/new', c.newService);
ownerRoutes.post('/services', c.createService);
ownerRoutes.get('/services/:serviceId', c.editService);
ownerRoutes.post('/services/:serviceId', c.updateService);
ownerRoutes.post('/services/:serviceId/delete', c.deleteService);

// Lines (take a number) and their free appointment times
ownerRoutes.get('/lines', c.lines);
ownerRoutes.get('/lines/new', c.newLine);
ownerRoutes.post('/lines', c.createLine);
ownerRoutes.get('/lines/:lineId/edit', c.editLine);
ownerRoutes.post('/lines/:lineId', c.updateLine);
ownerRoutes.get('/lines/:lineId/slots', c.slots);
ownerRoutes.post('/lines/:lineId/slots/generate', c.generateSlots);
ownerRoutes.post('/lines/:lineId/slots', c.addSlot);
ownerRoutes.post('/lines/:lineId/slots/close-day', c.closeDay);
ownerRoutes.post('/slots/:slotId/toggle', c.toggleSlot);
ownerRoutes.post('/slots/:slotId/delete', c.deleteSlot);

// Staff
ownerRoutes.get('/operators', c.operators);
ownerRoutes.get('/operators/new', c.newOperator);
ownerRoutes.post('/operators', c.createOperator);
ownerRoutes.get('/operators/:id', c.editOperator);
ownerRoutes.post('/operators/:id', c.updateOperator);

// Reports, reviews, audit
ownerRoutes.get('/reports', c.reports);
ownerRoutes.get('/reports/export.csv', c.exportCsv);
ownerRoutes.get('/reviews', c.reviews);
ownerRoutes.post('/reviews/:id/reply', c.replyReview);
ownerRoutes.get('/audit', c.audit);
