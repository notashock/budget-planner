import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { verifyToken } from '../utils/jwt.js';
import { readAuthCookie } from '../utils/authCookie.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates whether a given string is a valid standard RFC-4122 UUID.
 * Shields PostgreSQL from 22P02 invalid input syntax errors caused by legacy MongoDB ObjectIds.
 * @param {*} id
 * @returns {boolean}
 */
export function isValidUuid(id) {
  if (typeof id !== 'string') return false;
  return UUID_REGEX.test(id.trim());
}

/**
 * Resolves the authenticated user from the Authorization Bearer header (mobile)
 * or the signed httpOnly auth cookie (web). Sets req.userId and req.user.
 * @param {import('express').Request} req
 * @returns {object|null}
 */
export function resolveAuthUser(req) {
  if (req.loginCancelled) return null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const decoded = verifyToken(token, config.jwtSecret);
    // Scoped tokens (capture, ADR 0078) never act as a full login
    if (decoded && !decoded.scope && decoded.userId && isValidUuid(decoded.userId)) {
      req.userId = decoded.userId;
      req.user = decoded;
      return decoded;
    }
  }

  // Web app: signed token in the httpOnly auth cookie
  const cookieToken = readAuthCookie(req);
  if (cookieToken) {
    const decoded = verifyToken(cookieToken, config.jwtSecret);
    if (decoded && !decoded.scope && decoded.userId && isValidUuid(decoded.userId)) {
      req.userId = decoded.userId;
      req.user = decoded;
      req.authVia = 'cookie';
      return decoded;
    }
  }

  return null;
}

// These work whatever state the login is in, so they skip the check below.
const NO_LOGIN_NEEDED = new Set([
  '/auth/login', '/auth/register', '/auth/register/confirm', '/auth/password/forgot', '/auth/password/reset', '/auth/logout',
  '/auth/google/start', '/auth/google/callback'
]);

/**
 * Refuses logins cancelled by "Sign out everywhere" (ADR 0081). A login is a signed
 * token that stays valid until it expires, so the number inside it is compared with
 * the user's row. Runs once per request, before anything reads the login.
 * Tokens from before this check carry no number and count as 0, the column's default.
 */
export async function rejectCancelledLogins(req, res, next) {
  if (NO_LOGIN_NEEDED.has(req.path)) return next();
  const login = resolveAuthUser(req);
  if (!login) return next();
  try {
    const [user] = await db
      .select({ sessionVersion: s.users.sessionVersion })
      .from(s.users)
      .where(eq(s.users.id, login.userId));
    if (!user || user.sessionVersion !== (login.sessionVersion ?? 0)) {
      req.loginCancelled = true;
      req.userId = undefined;
      req.user = undefined;
      req.authVia = undefined;
    }
    return next();
  } catch (err) {
    // A 500, not a 401: the apps sign the user out on a 401
    return next(err);
  }
}

/**
 * Express middleware enforcing authentication via Bearer token or auth cookie.
 */
export function requireAuth(req, res, next) {
  const user = resolveAuthUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  next();
}
