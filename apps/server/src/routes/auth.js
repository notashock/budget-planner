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

export const authRouter = express.Router();

const MIN_PASSWORD_LENGTH = 8;
// bcrypt reads no further, so anything after this would silently not count
const MAX_PASSWORD_BYTES = 72;
const DAY_SEC = 24 * 60 * 60;

// Checked when the email has no account, so that answer takes as long as a wrong
// password does and the timing doesn't tell which emails are registered.
const NO_ACCOUNT_HASH = bcrypt.hashSync('no account has this password', 10);

/**
 * The sign-in answer. The web app (which sends X-Requested-With) gets its login only as
 * the httpOnly cookie, so page scripts never see it; the mobile app keeps the token itself.
 */
function signedIn(req, user, token) {
  return {
    user: { id: user.id, _id: user.id, email: user.email },
    ...(req.get('X-Requested-With') ? {} : { token })
  };
}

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
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many registrations from this IP. Please try again later.' }
});

// Register new user
authRouter.post('/register', registerLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Valid email and password required' });
    }

    // Real validation instead of pattern blocking: a plain address with no spaces
    // or markup characters, one @, and a dotted domain.
    const trimmedEmail = email.trim();
    if (trimmedEmail.length > 254 || !/^[^\s@<>()",;:]+@[^\s@<>()",;:']+\.[^\s@<>()",;:']{2,}$/.test(trimmedEmail)) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
    }

    if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
      return res.status(400).json({ error: `Password can be at most ${MAX_PASSWORD_BYTES} characters` });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await db.query.users.findFirst({
      where: eq(s.users.email, normalizedEmail)
    });
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [user] = await db.insert(s.users).values({
      email: normalizedEmail,
      passwordHash
    }).returning();

    // Create default settings for user
    await db.insert(s.settings).values({
      userId: user.id,
      defaultIncomeAmount: 0,
      defaultIncomeCreditDay: 1,
      defaultSafetyFloor: 0,
      defaultUnplannedAllowance: 0,
      currencySymbol: '₹',
      aiAssistantEnabled: false,
      theme: 'system'
    });

    const token = signToken(
      { userId: user.id, email: user.email, sessionVersion: user.sessionVersion },
      config.jwtSecret,
      config.sessionMaxAgeDays
    );

    setAuthCookie(res, token);
    return res.status(201).json(signedIn(req, user, token));
  } catch (err) {
    // Two sign-ups with one email at the same moment: the second is refused by the database
    if ((err.code ?? err.cause?.code) === '23505') return res.status(409).json({ error: 'Email already registered' });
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

    const token = signToken(
      { userId: user.id, email: user.email, sessionVersion: user.sessionVersion },
      config.jwtSecret,
      config.sessionMaxAgeDays
    );

    setAuthCookie(res, token);
    return res.json(signedIn(req, user, token));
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
      user: { id: user.id, _id: user.id, email: user.email },
      settings: serialize(userSettings),
      // Only the mobile app keeps its own token; page scripts never see the cookie's
      ...(viaBearer && renewed ? { token: renewed } : {})
    });
  } catch (err) {
    console.error('Session retrieval error:', safeError(err));
    return res.status(500).json({ error: 'Failed to retrieve session' });
  }
});
