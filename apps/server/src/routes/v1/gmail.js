import express from 'express';
import { requireAuth, resolveAuthUser } from '../../middleware/auth.js';
import { GmailService } from '../../domain/gmailService.js';
import { appUrl, backToAppPage } from '../../utils/googleReturn.js';
import { route } from '../routeHelpers.js';

// Email capture (ADR 0105): read-only Gmail access, given and taken back by the user.
export const v1GmailRouter = express.Router();

// Google only returns to addresses registered with it, so a forged Host header leads nowhere
const callbackUrl = (req) => `${appUrl(req)}/api/v1/gmail/callback`;

// Google returns here. In a browser the login cookie says who is signed in. The Android app has
// its login in the app, so the code is handed over to it and it calls /finish itself.
v1GmailRouter.get('/callback', route(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  if (GmailService.readState(state)?.from === 'app') {
    return res.type('html').send(backToAppPage('gmail', { code, state }));
  }
  let result = 'failed';
  const login = resolveAuthUser(req);
  if (login) {
    result = await GmailService.finish(login.userId, { code, state }).then(() => 'connected', () => 'failed');
  }
  return res.redirect(303, `/?gmail=${result}`);
}));

v1GmailRouter.use(requireAuth);

// GET /api/v1/gmail -> { available, connected, email, needsReconnect, lastCheckedAt }
v1GmailRouter.get('/', route(async (req, res) => res.success(await GmailService.status(req.userId))));
// POST /api/v1/gmail/connect { from: 'web' | 'app' } -> { url } to open
v1GmailRouter.post('/connect', route(async (req, res) => res.success(await GmailService.start(req.userId, { from: req.body?.from, redirectUri: callbackUrl(req) }))));
// POST /api/v1/gmail/finish { code, state } (Android)
v1GmailRouter.post('/finish', route(async (req, res) => res.success(await GmailService.finish(req.userId, req.body))));
// POST /api/v1/gmail/sync -> the status, plus { added }
v1GmailRouter.post('/sync', route(async (req, res) => res.success(await GmailService.sync(req.userId))));
v1GmailRouter.delete('/', route(async (req, res) => res.success(await GmailService.disconnect(req.userId))));
