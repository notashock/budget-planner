import express from 'express';
import { setAuthCookie, clearAuthCookie } from '../utils/authCookie.js';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db, withTransaction } from '../db/index.js';
import * as s from '../db/schema.js';
import { config } from '../config.js';
import { signToken } from '../utils/jwt.js';
import { resolveAuthUser, requireAuth, isValidUuid } from '../middleware/auth.js';
import { serialize } from '../utils/serializer.js';
import { sharedRateLimitStore } from '../middleware/rateLimitStore.js';
import { safeError } from '../utils/safeError.js';
import {
  createUser, hashPassword, isDuplicate, isValidEmail, normalizeEmail, passwordProblem, publicUser, startLogin
} from '../utils/credentials.js';
import { mailer } from '../services/mailer.js';
import { authEmailRouter, codeSendLimits, sendSignupCode } from './authEmail.js';

export const authRouter = express.Router();
authRouter.use(authEmailRouter);

const DAY_SEC = 24 * 60 * 60;

// Checked when the email has no account, so that answer takes as long as a wrong
// password does and the timing doesn't tell which emails are registered.
const NO_ACCOUNT_HASH = bcrypt.hashSync('no account has this password', 10);

/**
 * A fresh token for a login past half its life, so someone who uses the app every
 * day isn't signed out every two weeks. Null when it isn't due yet, or when the
 * password was typed longer ago than the renewal limit, so a copied login can't renew
 * itself forever. It keeps the old login's session version, not the user's current one:
 * a login cancelled while this runs must not come back to life.
 */
function renewedToken(auth, user) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!auth.iat || !auth.exp || nowSec < (auth.iat + auth.exp) / 2) return null;
  const signedInAt = auth.signedInAt || auth.iat;
  const daysLeft = (signedInAt + config.sessionRenewalLimitDays * DAY_SEC - nowSec) / DAY_SEC;
  const days = Math.min(config.sessionMaxAgeDays, daysLeft);
  if (nowSec + days * DAY_SEC <= auth.exp) return null;
  return signToken(
    { userId: user.id, email: user.email, signedInAt, sessionVersion: auth.sessionVersion ?? 0 },
    config.jwtSecret,
    days
  );
}

// Counts live in Postgres (middleware/rateLimitStore.js) so every serverless
// instance shares them. If that table can't be reached the request goes on:
// login needs the database anyway.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedRateLimitStore('login-ip'),
  passOnStoreError: true,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many login attempts. Please try again later.' }
});

// Guessing one account's password from many IPs: count failed logins per email
// too. Successful logins don't count, so the owner is never locked out by their
// own sign-ins, and the window is short so a stranger can only delay them briefly.
const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedRateLimitStore('login-email'),
  passOnStoreError: true,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => String(req.body?.email || '').trim().toLowerCase() || 'no-email',
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many login attempts for this account. Please try again later.' }
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 2,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedRateLimitStore('register-ip'),
  passOnStoreError: true,
  // With email codes on, the limits on sending codes apply instead
  skip: () => process.env.NODE_ENV === 'test' || mailer.enabled(),
  message: { error: 'Too many registrations from this IP. Please try again later.' }
});

const signupCodeLimits = codeSendLimits.map((limit) => (req, res, next) => (mailer.enabled() ? limit(req, res, next) : next()));

// Register new user. When this server can send email, this only sends a code and
// /register/confirm creates the account (ADR 0092).
authRouter.post('/register', registerLimiter, signupCodeLimits, async (req, res) => {
  try {
    const { password } = req.body;
    const email = normalizeEmail(req.body.email);
    if (!email || !password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Valid email and password required' });
    }
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    const problem = passwordProblem(password);
    if (problem) return res.status(400).json({ error: problem });

    if (mailer.enabled()) {
      // Apps from before email codes have nowhere to type one
      if (req.body.emailCode !== true) {
        return res.status(400).json({ error: 'Update the app, or refresh this page, to create an account' });
      }
      return await sendSignupCode(res, email);
    }

    const user = await createUser(email, await hashPassword(password));
    return res.status(201).json(startLogin(req, res, user));
  } catch (err) {
    if (isDuplicate(err)) return res.status(409).json({ error: 'Email already registered' });
    console.error('Registration error:', safeError(err));
    return res.status(500).json({ error: 'Failed to register user' });
  }
});

// Login
authRouter.post('/login', loginLimiter, loginEmailLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await db.query.users.findFirst({
      where: eq(s.users.email, normalizedEmail)
    });
    const isValid = await bcrypt.compare(password, user ? user.passwordHash : NO_ACCOUNT_HASH);
    if (!user || !isValid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    return res.json(startLogin(req, res, user));
  } catch (err) {
    console.error('Login error:', safeError(err));
    return res.status(500).json({ error: 'Login failed' });
  }
});

// Logout
authRouter.post('/logout', (req, res) => {
  // Also clear the cookie left by the old server-side session store
  res.clearCookie('connect.sid');
  clearAuthCookie(res);
  return res.json({ message: 'Logged out successfully' });
});

// Sign out everywhere: cancels every login of this user, on this device too, and
// the capture tokens of their phones. For a lost phone or a login left behind.
authRouter.post('/logout-everywhere', requireAuth, async (req, res) => {
  try {
    await withTransaction(async () => {
      await db.update(s.users)
        .set({ sessionVersion: sql`${s.users.sessionVersion} + 1`, updatedAt: new Date() })
        .where(eq(s.users.id, req.userId));
      await db.update(s.captureTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(s.captureTokens.userId, req.userId), isNull(s.captureTokens.revokedAt)));
    });
    clearAuthCookie(res);
    return res.json({ message: 'Signed out on every device' });
  } catch (err) {
    console.error('Sign out everywhere error:', safeError(err));
    return res.status(500).json({ error: 'Could not sign out everywhere. Please try again.' });
  }
});

// Current User & Settings
authRouter.get('/me', async (req, res) => {
  try {
    const auth = resolveAuthUser(req);
    if (!auth || !auth.userId || !isValidUuid(auth.userId)) {
      return res.json({ user: null });
    }

    const user = await db.query.users.findFirst({
      where: eq(s.users.id, auth.userId)
    });
    if (!user) {
      return res.json({ user: null });
    }

    const userSettings = await db.query.settings.findFirst({
      where: eq(s.settings.userId, user.id)
    });

    // One-time move of a valid Bearer token (from an older web version that kept
    // it in localStorage) into the httpOnly cookie.
    const authHeader = req.headers.authorization || '';
    const viaBearer = authHeader.startsWith('Bearer ') && req.authVia !== 'cookie';
    const renewed = renewedToken(auth, user);
    if (viaBearer || renewed) {
      setAuthCookie(res, renewed || authHeader.slice(7).trim());
    }

    return res.json({
      user: publicUser(user),
      settings: serialize(userSettings),
      // Only the mobile app keeps its own token; page scripts never see the cookie's
      ...(viaBearer && renewed ? { token: renewed } : {})
    });
  } catch (err) {
    console.error('Session retrieval error:', safeError(err));
    return res.status(500).json({ error: 'Failed to retrieve session' });
  }
});
