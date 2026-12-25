import { rateLimit } from 'express-rate-limit';

/**
 * At most `max` requests a minute from one signed-in user, far above what the apps send.
 * Counted in memory, so per server instance: a shared count would add a database round
 * trip to every request. Runs after rejectCancelledLogins, which sets req.userId.
 */
export function userRequestLimit(max = 600) {
  return rateLimit({
    windowMs: 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.userId,
    skip: (req) => !req.userId,
    message: { error: 'Too many requests. Please wait a minute and try again.' }
  });
}
