// Housekeeping run by the job runner:
//   • day close (every 15 minutes, each company in its own time zone): confirmed appointments of
//     previous days count as attended (completed) unless the company marked them as a no-show
//   • hourly: old OTP codes and expired sessions are deleted
import * as branchModel from '../models/branch.model.js';
import * as misc from '../models/misc.model.js';
import { deleteExpiredSessions } from '../config/sessionStore.js';
import { closePastDays } from './appointment.service.js';

export async function dayClose() {
  for (const branch of await branchModel.listAll()) await closePastDays(branch);
}

export async function hourlyCleanup() {
  await misc.deleteOldOtps();
  await deleteExpiredSessions();
}
