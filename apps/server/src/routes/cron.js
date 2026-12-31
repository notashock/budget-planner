import express from 'express';
import { SalaryCycleJob } from '../services/salaryCycleJob.js';
import { isCronAuthorized } from '../utils/cronAuth.js';
import { pool } from '../db/index.js';
import { dropExpiredKeys } from '../middleware/idempotency.js';
import { dropEndedWindows } from '../middleware/rateLimitStore.js';
import { GmailService } from '../domain/gmailService.js';
import { safeError } from '../utils/safeError.js';
import { dropExpiredCodes } from '../services/emailCodes.js';

/**
 * Scheduled jobs, called by Vercel Cron (vercel.json). app.js mounts this before
 * the /api routers that need a signed-in user: the caller is a scheduler with a
 * shared secret, not a user.
 */
export const cronRouter = express.Router();

cronRouter.get('/salary-cycle', async (req, res) => {
  // Closed unless CRON_SECRET is set and matches (see utils/cronAuth.js)
  if (!isCronAuthorized(req.headers.authorization, process.env.CRON_SECRET)) {
    return res.status(401).json({ status: 'error', message: 'Unauthorized cron request' });
  }
  await SalaryCycleJob.runJob(); // logs its own failures, user by user
  for (const cleanUp of [dropExpiredKeys, dropEndedWindows, dropExpiredCodes]) {
    await cleanUp(pool).catch((err) => console.warn('[Cron] Clean-up failed:', err.message));
  }
  await GmailService.syncAll().catch((err) => console.warn('[Cron] Email check failed:', safeError(err)));
  return res.json({ status: 'success', timestamp: new Date().toISOString() });
});
