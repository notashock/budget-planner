import bcrypt from 'bcryptjs';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db, withTransaction } from '../db/index.js';
import * as s from '../db/schema.js';
import { setAuthCookie } from './authCookie.js';
import { signToken } from './jwt.js';

const MIN_PASSWORD_LENGTH = 8;
// bcrypt reads no further, so anything after this would silently not count
const MAX_PASSWORD_BYTES = 72;

export const normalizeEmail = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '');

/** A plain address with no spaces or markup characters, one @, and a dotted domain. */
export function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@<>()",;:]+@[^\s@<>()",;:']+\.[^\s@<>()",;:']{2,}$/.test(email);
}

/** Why a new password can't be used, or null. */
export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    return `Password can be at most ${MAX_PASSWORD_BYTES} characters`;
  }
  return null;
}

export const hashPassword = (password) => bcrypt.hash(password, 10);

/**
 * Ends every login of a user and the SMS capture of their phones, saving `changes`
 * to the user with it. `keepCaptureToken` is the id of one phone's token to leave alone.
 */
export function endLogins(userId, changes = {}, keepCaptureToken = null) {
  return withTransaction(async () => {
    const [user] = await db.update(s.users)
      .set({ ...changes, sessionVersion: sql`${s.users.sessionVersion} + 1`, updatedAt: new Date() })
      .where(eq(s.users.id, userId))
      .returning();
    await db.update(s.captureTokens)
      .set({ revokedAt: new Date() })
      .where(and(
        eq(s.captureTokens.userId, userId),
        isNull(s.captureTokens.revokedAt),
        keepCaptureToken ? ne(s.captureTokens.id, keepCaptureToken) : undefined
      ));
    return user;
  });
}

/** The user as both apps see it. */
export const publicUser = (user) => ({
  id: user.id,
  _id: user.id,
  email: user.email,
  emailVerified: Boolean(user.emailVerifiedAt),
  hasPassword: Boolean(user.passwordHash),
  // `available`: this server offers Google sign-in. `email`: the connected Google account, or null
  google: { available: googleSignInEnabled(), email: user.googleEmail || null }
});

export const googleSignInEnabled = () => Boolean(config.googleSignIn.clientId && config.googleSignIn.clientSecret);

/** A new user with default settings. `more`: other columns. Throws 23505 when the email is taken. */
export async function createUser(email, passwordHash, more = {}) {
  return withTransaction(async () => {
    const [user] = await db.insert(s.users).values({ ...more, email, passwordHash }).returning();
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
    return user;
  });
}

export const isDuplicate = (err) => (err.code ?? err.cause?.code) === '23505';

/**
 * Signs `user` in and gives the answer's body. The web app (which sends X-Requested-With)
 * gets its login only as the httpOnly cookie, so page scripts never see it; the mobile
 * app keeps the token itself.
 */
export function startLogin(req, res, user) {
  const token = signToken(
    { userId: user.id, email: user.email, sessionVersion: user.sessionVersion },
    config.jwtSecret,
    config.sessionMaxAgeDays
  );
  setAuthCookie(res, token);
  return { user: publicUser(user), ...(req.get('X-Requested-With') ? {} : { token }) };
}
