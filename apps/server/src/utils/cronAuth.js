import crypto from 'crypto';

/**
 * Whether a request may run the scheduled jobs. Vercel Cron sends
 * `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is set on the project.
 *
 * Fails closed: with no secret configured, nobody may run the jobs. The job
 * touches every user's months, so an unset secret must not leave it public.
 *
 * @param {string|undefined} authHeader - the request's Authorization header
 * @param {string|undefined} secret - CRON_SECRET
 * @returns {boolean}
 */
export function isCronAuthorized(authHeader, secret) {
  const expectedSecret = String(secret || '').trim();
  if (!expectedSecret || typeof authHeader !== 'string') return false;
  const given = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${expectedSecret}`);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
