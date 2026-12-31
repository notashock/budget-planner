import crypto from 'crypto';
import express from 'express';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { requireAuth, resolveAuthUser } from '../middleware/auth.js';
import { challengeOf, googleSignIn, signInUrl } from '../services/googleSignIn.js';
import { mailer } from '../services/mailer.js';
import { createUser, googleSignInEnabled, isDuplicate, publicUser, startLogin } from '../utils/credentials.js';
import { appUrl, backToAppPage } from '../utils/googleReturn.js';
import { signToken, verifyToken } from '../utils/jwt.js';
import { findByEmail, findById, handle, limiter, passwordMatches, passwordTryLimit, TOO_MANY_TRIES } from './authEmail.js';

/**
 * "Continue with Google", next to email and password (ADR 0107).
 *
 * Whoever starts keeps a secret (the browser in an httpOnly cookie, the Android app in its own
 * storage) and only its hash goes to Google and into the signed `state`. Finishing needs the
 * secret, so a stolen or planted return link is useless.
 */
export const authGoogleRouter = express.Router();

const MINUTE = 60 * 1000;
const STATE_DAYS = 10 / (24 * 60);
const COOKIE = 'bp_google';
const cookieOptions = () => ({ httpOnly: true, secure: config.isProduction, sameSite: 'lax', path: '/api/auth/google' });
const readCookie = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];

const callbackUrl = (req) => `${appUrl(req)}/api/auth/google/callback`;
const tryLimit = limiter('google-ip', 15 * MINUTE, 40, TOO_MANY_TRIES);
const EXPIRED = 'This Google sign-in has expired. Try again.';
const TAKEN = 'This Google account is already connected to another Budget Planner account';

/** A refusal the person can read. */
class Refused extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const answering = (failed, run) => handle(failed, async (req, res) => {
  try {
    return await run(req, res);
  } catch (err) {
    if (err instanceof Refused) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

function needsGoogle(req, res, next) {
  if (googleSignInEnabled()) return next();
  return res.status(503).json({ error: 'Google sign-in is not set up on this server' });
}

const findByGoogle = (sub) => db.query.users.findFirst({ where: eq(s.users.googleSub, sub) });

/** Connects a Google account to a user that has none, and tells their inbox. */
async function connect(user, google) {
  const confirms = google.ownsEmail && google.email === user.email && !user.emailVerifiedAt;
  let changed;
  try {
    [changed] = await db.update(s.users)
      .set({ googleSub: google.sub, googleEmail: google.email, updatedAt: new Date(), ...(confirms ? { emailVerifiedAt: new Date() } : {}) })
      // Still the account that was checked: another request may have changed it
      .where(and(eq(s.users.id, user.id), eq(s.users.email, user.email), isNull(s.users.googleSub)))
      .returning();
  } catch (err) {
    if (isDuplicate(err)) throw new Refused(TAKEN, 409);
    throw err;
  }
  if (!changed) throw new Refused(EXPIRED);
  if (mailer.enabled()) {
    await mailer.send({
      to: user.email,
      subject: 'Google sign-in was added to your Budget Planner account',
      text: `You can now sign in with the Google account ${google.email}. Your password, if you have one, still works.\n\nIf this wasn't you, reset your password from the sign-in screen, then disconnect Google in the app.`
    }).catch((err) => console.warn('Google sign-in notice not sent:', err.code || err.name));
  }
  return changed;
}

/** Google alone doesn't prove this account is theirs: the password has to, on /link. */
const askPassword = (user, google) => ({
  needsPassword: true,
  email: user.email,
  ticket: signToken({ scope: 'google-link', userId: user.id, email: user.email, google }, config.jwtSecret, STATE_DAYS)
});

/** Signing in or up. Returns { user } or the question for the password. */
async function enter(google) {
  const known = await findByGoogle(google.sub);
  if (known) return { user: known };

  const holder = await findByEmail(google.email);
  if (!holder) {
    if (!google.ownsEmail) {
      throw new Refused('Create an account with this email and a password first, then connect Google to it');
    }
    try {
      return { user: await createUser(google.email, null, { emailVerifiedAt: new Date(), googleSub: google.sub, googleEmail: google.email }) };
    } catch (err) {
      if (!isDuplicate(err)) throw err;
      // Two taps at once: the other one made the account
      const user = await findByGoogle(google.sub);
      if (user) return { user };
      throw new Refused('Email already registered', 409);
    }
  }
  if (holder.googleSub) throw new Refused('This email signs in with a different Google account. Use your password instead.', 409);
  // Both sides proved the same inbox, which could reset the password anyway
  if (google.ownsEmail && holder.emailVerifiedAt) return { user: await connect(holder, google) };
  if (!holder.passwordHash) throw new Refused('Reset your password to sign in', 409);
  // Never confirmed: a stranger may have signed up with this address before its owner came
  return askPassword(holder, google);
}

/** Connecting Google to the account that is signed in. */
async function connectTo(userId, google) {
  const user = await findById(userId);
  if (user.googleSub === google.sub) return { user };
  if (user.googleSub) throw new Refused('Disconnect the other Google account first', 409);
  if (await findByGoogle(google.sub)) throw new Refused(TAKEN, 409);
  // The same address needs nothing more. Another one is a new way in, so a login left open isn't enough.
  if (google.ownsEmail && google.email === user.email) return { user: await connect(user, google) };
  if (!user.passwordHash) throw new Refused('Set a password first');
  return askPassword(user, google);
}

// GET /api/auth/google -> { available }
authGoogleRouter.get('/', (req, res) => res.json({ available: googleSignInEnabled() }));

/** Answers { url } of Google's page. `userId`: connect to this account; null: sign in or up. */
function start(req, res, userId) {
  const fromApp = req.body?.from === 'app';
  let challenge = req.body?.challenge;
  if (!fromApp) {
    const verifier = crypto.randomBytes(32).toString('base64url');
    challenge = challengeOf(verifier);
    res.cookie(COOKIE, verifier, { ...cookieOptions(), maxAge: 10 * MINUTE });
  } else if (typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge)) {
    throw new Refused('Update the app to sign in with Google');
  }
  const redirectUri = callbackUrl(req);
  const state = signToken({ scope: 'google', from: fromApp ? 'app' : 'web', challenge, redirectUri, connectTo: userId }, config.jwtSecret, STATE_DAYS);
  return res.json({ url: signInUrl({ state, challenge, redirectUri }) });
}

authGoogleRouter.post('/start', needsGoogle, tryLimit, answering('Could not open Google', (req, res) => start(req, res, null)));
authGoogleRouter.post('/connect', requireAuth, needsGoogle, tryLimit, answering('Could not open Google', (req, res) => start(req, res, req.userId)));

function readState(value) {
  const state = verifyToken(String(value || ''), config.jwtSecret);
  return state?.scope === 'google' ? state : null;
}

// Google returns here. The page or app that started then calls /finish with what came back.
authGoogleRouter.get('/callback', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const text = (value) => (typeof value === 'string' ? value : '');
  const back = { code: text(req.query.code), state: text(req.query.state) };
  if (readState(back.state)?.from === 'app') return res.type('html').send(backToAppPage('signin', back));
  // After the # so the code reaches no server log on the way
  return res.redirect(303, `/#google?${new URLSearchParams(back)}`);
});

// POST /api/auth/google/finish { code, state, verifier (Android) }
// -> a login, { user, connected } after connecting, or { needsPassword, email, ticket }
authGoogleRouter.post('/finish', needsGoogle, tryLimit, answering('Google sign-in failed', async (req, res) => {
  const state = readState(req.body?.state);
  const verifier = state?.from === 'app' ? req.body?.verifier : readCookie(req);
  res.clearCookie(COOKIE, cookieOptions());
  if (!state || typeof verifier !== 'string' || challengeOf(verifier) !== state.challenge) throw new Refused(EXPIRED);
  if (state.connectTo && resolveAuthUser(req)?.userId !== state.connectTo) throw new Refused(EXPIRED);
  if (!req.body?.code) throw new Refused('Google sign-in was cancelled');

  let google;
  try {
    google = await googleSignIn.identity({ code: String(req.body.code), verifier, redirectUri: state.redirectUri });
  } catch (err) {
    console.warn('[Google sign-in]', err.message);
    throw new Refused('Google did not answer as expected. Try again.', 502);
  }
  const result = state.connectTo ? await connectTo(state.connectTo, google) : await enter(google);
  if (result.needsPassword) return res.json(result);
  return res.json(state.connectTo ? { user: publicUser(result.user), connected: true } : startLogin(req, res, result.user));
}));

// POST /api/auth/google/link { ticket, password } -> connects and signs in
authGoogleRouter.post('/link', needsGoogle, tryLimit, (req, res, next) => {
  const ticket = verifyToken(String(req.body?.ticket || ''), config.jwtSecret);
  if (ticket?.scope !== 'google-link') return res.status(400).json({ error: EXPIRED });
  req.ticket = ticket;
  req.userId = ticket.userId; // passwordTryLimit counts per account
  return next();
}, passwordTryLimit, answering('Could not connect Google', async (req, res) => {
  const user = await findById(req.ticket.userId);
  if (!user || user.email !== req.ticket.email) throw new Refused(EXPIRED);
  if (!(await passwordMatches(req.body?.password, user))) throw new Refused('That password is wrong');
  return res.json(startLogin(req, res, await connect(user, req.ticket.google)));
}));

// DELETE /api/auth/google -> { user }
authGoogleRouter.delete('/', requireAuth, answering('Could not disconnect Google', async (req, res) => {
  // Without a password there would be no way back in
  const [user] = await db.update(s.users)
    .set({ googleSub: null, googleEmail: null, updatedAt: new Date() })
    .where(and(eq(s.users.id, req.userId), isNotNull(s.users.passwordHash)))
    .returning();
  if (!user) throw new Refused('Set a password first');
  return res.json({ user: publicUser(user) });
}));
