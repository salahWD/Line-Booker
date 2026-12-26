import { Router } from 'express';
import { numericIdParams } from '../middleware/params.js';
import * as c from '../controllers/owner.controller.js';
import { requireRole } from '../middleware/auth.js';
import { imageUpload } from '../middleware/media.js';
import { uploadLimiter } from '../middleware/rateLimits.js';
import { countPendingForCompany } from '../services/change-request.service.js';
import { countAwaitingClinic } from '../services/appointment.service.js';

export const ownerRoutes = numericIdParams(Router());
ownerRoutes.use(requireRole('business_owner'));

// Old plan links (plans were removed: every company has every feature).
ownerRoutes.get(['/plan', '/plan/*rest'], (req, res) => res.redirect(301, '/owner'));

// The menu shows the new bookings waiting for the clinic and the customers' requests.
ownerRoutes.use(async (req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/live')) {
    const [bookings, requests] = await Promise.all([countAwaitingClinic(req.user), countPendingForCompany(req.user)]);
    res.locals.navCounts = { '/owner': bookings, '/owner/appointments': bookings, '/owner/requests': requests };
  }
  next();
});
ownerRoutes.get('/', c.dashboard);
// What the menu badges show; the page asks every 30 s (new bookings arrive without a reload).
ownerRoutes.get('/live', c.liveCounts);

// Appointments: the day's list, attendance (after the start time), notes, cancel
ownerRoutes.get('/appointments', c.appointmentsPage);
ownerRoutes.get('/appointments/:id', c.appointmentPage);
ownerRoutes.post('/appointments/:id/mark/:outcome', c.appointmentAttendance); // attended | no-show
ownerRoutes.post('/appointments/:id/accept', c.appointmentAccept); // a new booking: the clinic accepts it
ownerRoutes.post('/appointments/:id/decline', c.appointmentDecline); // … or turns it down
ownerRoutes.post('/appointments/:id/cancel', c.appointmentCancel);
ownerRoutes.post('/appointments/:id/notes', c.appointmentNote);
ownerRoutes.post('/appointments/:id/offer', c.proposeOffer); // the procedure after the visit
ownerRoutes.post('/offers/:offerId/withdraw', c.withdrawOffer);

// Customers' requests to cancel or move a confirmed booking
ownerRoutes.get('/requests', c.requestsPage);
ownerRoutes.post('/requests/:requestId/approve', c.approveRequest);
ownerRoutes.post('/requests/:requestId/reject', c.rejectRequest);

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

// Opening hours, holidays, booking rules
ownerRoutes.get('/settings', c.settingsPage);
ownerRoutes.post('/settings', c.saveSettings);
ownerRoutes.post('/settings/hours', c.saveHours);
ownerRoutes.post('/settings/holidays', c.addHoliday);
ownerRoutes.post('/settings/holidays/:holidayId/delete', c.removeHoliday);

// Services (what customers book, with a price)
ownerRoutes.get('/services', c.services);
ownerRoutes.get('/services/new', c.newService);
ownerRoutes.post('/services', c.createService);
ownerRoutes.get('/services/:serviceId', c.editService);
ownerRoutes.post('/services/:serviceId', c.updateService);
ownerRoutes.post('/services/:serviceId/delete', c.deleteService);

// Departments and their free appointment times
ownerRoutes.get('/departments', c.departments);
ownerRoutes.get('/departments/new', c.newDepartment);
ownerRoutes.post('/departments', c.createDepartment);
ownerRoutes.get('/departments/:departmentId/edit', c.editDepartment);
ownerRoutes.post('/departments/:departmentId', c.updateDepartment);
ownerRoutes.get('/departments/:departmentId/slots', c.slots);
ownerRoutes.post('/departments/:departmentId/slots/generate', c.generateSlots);
ownerRoutes.post('/departments/:departmentId/slots', c.addSlot);
ownerRoutes.post('/departments/:departmentId/slots/close-day', c.closeDay);
ownerRoutes.post('/slots/:slotId/toggle', c.toggleSlot);
ownerRoutes.post('/slots/:slotId/delete', c.deleteSlot);

// Reports, reviews, audit
ownerRoutes.get('/reports', c.reports);
ownerRoutes.get('/reports/export.csv', c.exportCsv);
ownerRoutes.get('/reviews', c.reviews);
ownerRoutes.post('/reviews/:id/reply', c.replyReview);
ownerRoutes.get('/audit', c.audit);
