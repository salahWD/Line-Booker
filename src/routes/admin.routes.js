import { Router } from 'express';
import { numericIdParams } from '../middleware/params.js';
import * as c from '../controllers/admin.controller.js';
import { requireRole } from '../middleware/auth.js';
import { countPending as pendingPayments } from '../models/payment.model.js';
import { countRefundsDue } from '../models/appointment.model.js';
import { countAwaitingApproval } from '../models/business.model.js';

export const adminRoutes = numericIdParams(Router());
adminRoutes.use(requireRole('platform_admin'));
// The menu shows the payments to check, the refunds to send and the companies to approve.
adminRoutes.use(async (req, res, next) => {
  if (req.method === 'GET') {
    const [payments, refunds, companies] = await Promise.all([pendingPayments(), countRefundsDue(), countAwaitingApproval()]);
    res.locals.navCounts = { '/admin/payments': payments, '/admin/refunds': refunds, '/admin/businesses': companies };
  }
  next();
});

adminRoutes.get('/', c.dashboard);

adminRoutes.get('/businesses', c.businesses);
adminRoutes.get('/businesses/new', c.newBusiness);
adminRoutes.post('/businesses', c.createBusiness);
adminRoutes.post('/businesses/:id/active', c.toggleBusiness);
adminRoutes.post('/businesses/:id/approve', c.approveBusiness);

adminRoutes.get('/settings', c.settings);
adminRoutes.post('/settings', c.saveSettings);

// Manual Whish payment verification (platform admin only)
adminRoutes.get('/payments', c.paymentQueue);
adminRoutes.post('/payments/:id/confirm', c.confirmPayment);
adminRoutes.post('/payments/:id/reject', c.rejectPayment);
adminRoutes.get('/payments/:id/proof', c.proof);
// Paid bookings that were cancelled: the whole amount goes back through Whish
adminRoutes.get('/refunds', c.refunds);
adminRoutes.post('/refunds/:id', c.markRefunded);

adminRoutes.get('/settlement', c.settlement);
adminRoutes.get('/notifications', c.notifications);
adminRoutes.get('/audit', c.audit);
