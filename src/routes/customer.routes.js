import { Router } from 'express';
import { numericIdParams } from '../middleware/params.js';
import * as me from '../controllers/customer.controller.js';
import * as book from '../controllers/booking.controller.js';
import * as push from '../controllers/push.controller.js';
import { requireCustomer } from '../middleware/auth.js';
import { bookingLimiter, apiLimiter } from '../middleware/rateLimits.js';

export const customerRoutes = numericIdParams(Router());

// Booking a date, step by step (browsing is public; holding a time needs login).
// :slug = the company link.
customerRoutes.get('/book/:slug', book.chooseService); // 1. department
customerRoutes.get('/book/:slug/:departmentId', book.chooseSlot); // 2. date and time
customerRoutes.post('/book/:slug/:departmentId', book.requireCustomerToBook, bookingLimiter, book.hold);
customerRoutes.get('/me/appointments/:ref/pay', requireCustomer, me.payPage); // 3. pay
customerRoutes.post('/me/appointments/:ref/pay/whish', requireCustomer, bookingLimiter, me.payOnline); // → Whish's page
customerRoutes.get('/me/appointments/:ref/pay/return', requireCustomer, me.payReturn); // back from Whish
customerRoutes.post('/me/appointments/:ref/pay/check', requireCustomer, me.payCheck); // "check again"
customerRoutes.get('/me/appointments/:ref/pay/status', requireCustomer, me.payStatus); // asked while Whish's frame is open
customerRoutes.get('/pay/done', me.payDone); // Whish's frame comes back here (public), hands the window to /pay/return
customerRoutes.post('/me/appointments/:ref/cash', requireCustomer, me.chooseCash); // pay at the clinic instead

// My area
customerRoutes.get('/me', requireCustomer, me.dashboard);
customerRoutes.get('/me/notifications', requireCustomer, me.notificationsPage);
customerRoutes.get('/me/account', requireCustomer, me.accountPage);
customerRoutes.post('/me/account', requireCustomer, me.saveAccount);
customerRoutes.get('/me/appointments/:ref', requireCustomer, me.appointmentPage);
customerRoutes.post('/me/appointments/:ref/cancel', requireCustomer, me.cancel);
customerRoutes.get('/me/appointments/:ref/reschedule', requireCustomer, me.rescheduleForm);
customerRoutes.post('/me/appointments/:ref/reschedule', requireCustomer, bookingLimiter, me.reschedule);
customerRoutes.post('/me/appointments/:ref/requests/:requestId/withdraw', requireCustomer, me.withdrawRequest);
customerRoutes.post('/me/appointments/:ref/notes', requireCustomer, me.addNote);
customerRoutes.post('/me/appointments/:ref/review', requireCustomer, me.addReview);

// The procedure the doctor set after a visit: see it, book a time for it (then pay), or decline it.
customerRoutes.get('/me/offers/:offerId', requireCustomer, me.offerPage);
customerRoutes.post('/me/offers/:offerId/book', requireCustomer, bookingLimiter, me.bookOffer);
customerRoutes.post('/me/offers/:offerId/decline', requireCustomer, me.declineOffer);

// Push notifications on the customer's devices (the reminder before each appointment).
customerRoutes.post('/push/tokens', apiLimiter, requireCustomer, push.register);
customerRoutes.post('/push/tokens/mock', apiLimiter, requireCustomer, push.registerMock);
