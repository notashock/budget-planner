import express from 'express';
import { config } from '../../config.js';
import { requireAuth, resolveAuthUser } from '../../middleware/auth.js';
import { GmailService } from '../../domain/gmailService.js';
import { route } from '../routeHelpers.js';

// Email capture (ADR 0095): read-only Gmail access, given and taken back by the user.
export const v1GmailRouter = express.Router();

// Google only returns to addresses registered with it, so a forged Host header leads nowhere
const callbackUrl = (req) => `${config.appUrl || `${req.protocol}://${req.get('host')}`}/api/v1/gmail/callback`;

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page between Google and the Android app: opens the app, with a link if the browser won't. */
function backToAppPage(params) {
  const link = escapeHtml(`budgetplanner://gmail?${new URLSearchParams(params)}`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${link}"><title>Budget Planner</title>
<style>:root{color-scheme:light dark}body{display:grid;place-items:center;min-height:100vh;margin:0;font:16px system-ui,sans-serif}a{padding:14px 24px;border-radius:14px;background:CanvasText;color:Canvas;text-decoration:none;font-weight:600}</style>
</head><body><a href="${link}">Back to Budget Planner</a></body></html>`;
}

// Google returns here. In a browser the login cookie says who is signed in. The Android app has
// its login in the app, so the code is handed over to it and it calls /finish itself.
v1GmailRouter.get('/callback', route(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  if (GmailService.readState(state)?.from === 'app') {
    return res.type('html').send(backToAppPage({ code, state }));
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
v1GmailRouter.post('/connect', route(async (req, res) => res.success(GmailService.start(req.userId, { from: req.body?.from, redirectUri: callbackUrl(req) }))));
// POST /api/v1/gmail/finish { code, state } (Android)
v1GmailRouter.post('/finish', route(async (req, res) => res.success(await GmailService.finish(req.userId, req.body))));
// POST /api/v1/gmail/sync -> the status, plus { added }
v1GmailRouter.post('/sync', route(async (req, res) => res.success(await GmailService.sync(req.userId))));
v1GmailRouter.delete('/', route(async (req, res) => res.success(await GmailService.disconnect(req.userId))));
