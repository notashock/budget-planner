import express from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid, requireAuth } from '../middleware/auth.js';
import { sharedRateLimitStore } from '../middleware/rateLimitStore.js';
import { CODE_MINUTES, createCode, takeCode } from '../services/emailCodes.js';
import { mailer } from '../services/mailer.js';
import {
  createUser, endLogins, hashPassword, isDuplicate, isValidEmail, normalizeEmail, passwordProblem, publicUser, startLogin
} from '../utils/credentials.js';
import { safeError } from '../utils/safeError.js';

/**
 * Password changes and everything confirmed by a code sent to an email (ADR 0092).
 * A request for a code always gets the same answer, whether or not the email has an
 * account: only the inbox tells.
 */
export const authEmailRouter = express.Router();

const WRONG_CODE = 'That code is wrong or has expired';
const MINUTE = 60 * 1000;

export const limiter = (name, windowMs, max, message, options = {}) => rateLimit({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedRateLimitStore(name),
  passOnStoreError: true,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: message },
  ...options
});

const TOO_MANY_CODES = 'Too many codes were asked for. Please try again later.';
export const TOO_MANY_TRIES = 'Too many tries. Please try again later.';
const askedEmail = (req) => normalizeEmail(req.body?.newEmail ?? req.body?.email) || 'no-email';

/** Before anything that sends a code. */
export const codeSendLimits = [
  limiter('code-ip', 60 * MINUTE, 10, TOO_MANY_CODES),
  limiter('code-email', 60 * MINUTE, 5, TOO_MANY_CODES, { keyGenerator: askedEmail })
];
const codeTryLimit = limiter('code-try-ip', 15 * MINUTE, 20, TOO_MANY_TRIES);
// A login left open must not become a way to guess the password. After requireAuth.
export const passwordTryLimit = limiter('password-try', 15 * MINUTE, 10, TOO_MANY_TRIES, {
  keyGenerator: (req) => req.userId,
  skipSuccessfulRequests: true
});

const signupKey = (email) => `signup:${email}`;
const resetKey = (email) => `reset:${email}`;
const changeKey = (userId) => `email:${userId}`;

export const findByEmail = (email) => db.query.users.findFirst({ where: eq(s.users.email, email) });
export const findById = (id) => db.query.users.findFirst({ where: eq(s.users.id, id) });

const codeText = (code, why) =>
  `${code} is your Budget Planner code. ${why}\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email and don't share the code.`;

/** Runs a handler; anything unexpected is logged without its values and answered as `failed`. */
export const handle = (failed, run) => async (req, res) => {
  try {
    return await run(req, res);
  } catch (err) {
    console.error(`${failed}:`, safeError(err));
    return res.status(500).json({ error: `${failed}. Please try again.` });
  }
};

/** Sends an email and answers that the code is on its way. */
async function sendAndAnswer(res, message) {
  try {
    await mailer.send(message);
  } catch (err) {
    // The mail server's reply can hold the address
    console.error('Email not sent:', err.code || err.name, err.responseCode || '');
    return res.status(502).json({ error: 'Could not send the email. Please try again.' });
  }
  return res.status(202).json({ codeSent: true });
}

function needsMail(req, res, next) {
  if (mailer.enabled()) return next();
  return res.status(503).json({ error: "This server can't send email yet" });
}

/** Sign-up, first step (routes/auth.js /register). The password waits for the code, so nobody can set it for someone else. */
export async function sendSignupCode(res, email) {
  const [taken, code] = await Promise.all([findByEmail(email), createCode(signupKey(email), email)]);
  return sendAndAnswer(res, taken
    ? {
        to: email,
        subject: 'You already have a Budget Planner account',
        text: 'Someone, probably you, tried to create a Budget Planner account with this email. It already has one: sign in, or choose "Forgot password?" on the sign-in screen.\n\nIf this wasn\'t you, ignore this email.'
      }
    : { to: email, subject: 'Your Budget Planner code', text: codeText(code, 'Type it in to create your account.') });
}

authEmailRouter.post('/register/confirm', codeTryLimit, handle('Failed to register user', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const problem = passwordProblem(req.body?.password);
  if (problem) return res.status(400).json({ error: problem });
  if (!(await takeCode(signupKey(email), req.body?.code))) return res.status(400).json({ error: WRONG_CODE });
  try {
    const user = await createUser(email, await hashPassword(req.body.password), { emailVerifiedAt: new Date() });
    return res.status(201).json(startLogin(req, res, user));
  } catch (err) {
    if (isDuplicate(err)) return res.status(409).json({ error: 'Email already registered' });
    throw err;
  }
}));

authEmailRouter.post('/password/forgot', needsMail, codeSendLimits, handle('Could not send the code', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  const [user, code] = await Promise.all([findByEmail(email), createCode(resetKey(email), email)]);
  return sendAndAnswer(res, user
    ? { to: email, subject: 'Your Budget Planner code', text: codeText(code, 'Type it in to set a new password.') }
    : {
        to: email,
        subject: 'No Budget Planner account with this email',
        text: "Someone, probably you, asked to reset a Budget Planner password for this email. It has no account: try another address, or create an account.\n\nIf this wasn't you, ignore this email."
      });
}));

authEmailRouter.post('/password/reset', codeTryLimit, handle('Could not reset the password', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const problem = passwordProblem(req.body?.password);
  if (problem) return res.status(400).json({ error: problem });
  if (!(await takeCode(resetKey(email), req.body?.code))) return res.status(400).json({ error: WRONG_CODE });
  // The code proves the inbox is theirs; every earlier login ends
  const account = await findByEmail(email);
  if (!account) return res.status(400).json({ error: WRONG_CODE });
  // A Google account under another address may be from whoever is being locked out
  const google = account.googleEmail === email ? {} : { googleSub: null, googleEmail: null };
  const user = await endLogins(account.id, { passwordHash: await hashPassword(req.body.password), emailVerifiedAt: new Date(), ...google });
  return res.json(startLogin(req, res, user));
}));

// A wrong password here answers 400: both apps sign the user out on a 401
const wrongPassword = (res) => res.status(400).json({ error: 'Your current password is wrong' });

export const passwordMatches = (password, user) =>
  Boolean(user?.passwordHash) && typeof password === 'string' && bcrypt.compare(password, user.passwordHash);

authEmailRouter.post('/password/change', requireAuth, passwordTryLimit, handle('Could not change the password', async (req, res) => {
  const problem = passwordProblem(req.body?.newPassword);
  if (problem) return res.status(400).json({ error: problem });
  const account = await findById(req.userId);
  if (account?.passwordHash) {
    if (!(await passwordMatches(req.body?.currentPassword, account))) return wrongPassword(res);
  } else if (!(await takeCode(resetKey(account.email), req.body?.code))) {
    // Signed up with Google: a code from /password/forgot stands in for the current password
    return res.status(400).json({ error: WRONG_CODE });
  }
  // A phone names its own SMS capture, which goes on; other phones stop with their logins
  const keep = isValidUuid(req.body.captureTokenId) ? req.body.captureTokenId : null;
  const user = await endLogins(req.userId, { passwordHash: await hashPassword(req.body.newPassword) }, keep);
  // Every other device is signed out; this one gets a new login
  return res.json(startLogin(req, res, user));
}));

// Also confirms the address an account already has: ask with that same email
authEmailRouter.post('/email/change', requireAuth, needsMail, codeSendLimits, passwordTryLimit, handle('Could not send the code', async (req, res) => {
  const newEmail = normalizeEmail(req.body?.newEmail);
  if (!isValidEmail(newEmail)) return res.status(400).json({ error: 'Enter a valid email address' });
  const user = await findById(req.userId);
  if (!user.passwordHash) return res.status(400).json({ error: 'Set a password first' });
  if (!(await passwordMatches(req.body?.password, user))) return wrongPassword(res);
  const [holder, code] = await Promise.all([findByEmail(newEmail), createCode(changeKey(user.id), newEmail)]);
  return sendAndAnswer(res, holder && holder.id !== user.id
    ? {
        to: newEmail,
        subject: 'This email already has a Budget Planner account',
        text: 'Someone, probably you, tried to move a Budget Planner account to this email. It already has an account of its own, so nothing was changed.'
      }
    : { to: newEmail, subject: 'Your Budget Planner code', text: codeText(code, 'Type it in to confirm this email for your account.') });
}));

authEmailRouter.post('/email/confirm', requireAuth, codeTryLimit, handle('Could not change the email', async (req, res) => {
  const newEmail = await takeCode(changeKey(req.userId), req.body?.code);
  if (!newEmail) return res.status(400).json({ error: WRONG_CODE });
  const before = await findById(req.userId);
  let user;
  try {
    [user] = await db.update(s.users)
      .set({ email: newEmail, emailVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(s.users.id, req.userId))
      .returning();
  } catch (err) {
    if (isDuplicate(err)) return res.status(409).json({ error: 'Email already registered' });
    throw err;
  }
  if (before.email !== newEmail) {
    // So a change the owner didn't make doesn't go unseen. The change stands either way.
    await mailer.send({
      to: before.email,
      subject: 'Your Budget Planner email was changed',
      text: `Your Budget Planner account now signs in with ${newEmail}.\n\nIf this wasn't you, someone knows your password: reply to this email.`
    }).catch((err) => console.warn('Old address not told:', err.code || err.name));
  }
  return res.json({ user: publicUser(user) });
}));
