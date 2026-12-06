import { Router } from 'express';
import { numericIdParams } from '../middleware/params.js';
import * as me from '../controllers/customer.controller.js';
import * as book from '../controllers/booking.controller.js';
import * as push from '../controllers/push.controller.js';
import { requireCustomer } from '../middleware/auth.js';
import { paymentProofUpload } from '../middleware/upload.js';
import { bookingLimiter, uploadLimiter, apiLimiter } from '../middleware/rateLimits.js';
import { ensureDevice } from '../middleware/device.js';

export const customerRoutes = numericIdParams(Router());

// Booking a service (browsing is public; holding a time needs login). :slug = the company link.
customerRoutes.get('/book/:slug', book.chooseService);
customerRoutes.get('/book/:slug/:serviceId', book.chooseSlot);
customerRoutes.post('/book/:slug/:serviceId', requireCustomer, bookingLimiter, book.hold);

// My area
customerRoutes.get('/me', requireCustomer, me.dashboard);
customerRoutes.get('/me/appointments/:ref', requireCustomer, me.appointmentPage);
customerRoutes.post('/me/appointments/:ref/cancel', requireCustomer, me.cancel);
customerRoutes.post('/me/appointments/:ref/check-in', requireCustomer, me.checkIn);
customerRoutes.get('/me/appointments/:ref/reschedule', requireCustomer, me.rescheduleForm);
customerRoutes.post('/me/appointments/:ref/reschedule', requireCustomer, bookingLimiter, me.reschedule);
customerRoutes.post('/me/appointments/:ref/payment', requireCustomer, uploadLimiter, paymentProofUpload, me.submitTransfer);
customerRoutes.post('/me/appointments/:ref/notes', requireCustomer, me.addNote);
customerRoutes.post('/me/appointments/:ref/review', requireCustomer, me.addReview);
customerRoutes.get('/me/payments/:id/proof', requireCustomer, me.proof);

// Push notification devices
// Guests can turn on push too: the token is saved against their device key.
customerRoutes.post('/push/tokens', apiLimiter, ensureDevice, push.register);
customerRoutes.post('/push/tokens/mock', apiLimiter, ensureDevice, push.registerMock);
