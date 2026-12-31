import { config } from '../config.js';

// The few Google calls email capture makes (ADR 0105). The only permission ever asked for is
// gmail.readonly: this app can't send, change or delete mail.

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TIMEOUT_MS = 10_000;

/** A failed Google call. `revoked`: the user took the permission back, or it ran out. */
export class GoogleError extends Error {
  constructor(what, status, reason) {
    super(`${what} failed (${status}${reason ? `, ${reason}` : ''})`);
    this.status = status;
    this.revoked = reason === 'invalid_grant';
  }
}

async function call(what, url, init = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await res.json().catch(() => ({}));
  // Only the short reason: Google's longer messages can quote the request
  if (!res.ok) throw new GoogleError(what, res.status, typeof body.error === 'string' ? body.error : body.error?.status);
  return body;
}

const postForm = (what, url, fields) => call(what, url, { method: 'POST', body: new URLSearchParams(fields) });
const client = () => ({ client_id: config.google.clientId, client_secret: config.google.clientSecret });

export function consentUrl({ state, redirectUri, loginHint }) {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_SCOPE,
    access_type: 'offline',
    prompt: 'consent', // Google only hands out a refresh token when it asks
    // Someone who signs in with Google isn't asked which account; Google's page can still switch it
    ...(loginHint ? { login_hint: loginHint } : {}),
    state
  })}`;
}

export const exchangeCode = (code, redirectUri) =>
  postForm('Google sign-in', 'https://oauth2.googleapis.com/token', { ...client(), code, redirect_uri: redirectUri, grant_type: 'authorization_code' });

export async function accessTokenFrom(refreshToken) {
  const body = await postForm('Google token refresh', 'https://oauth2.googleapis.com/token', { ...client(), refresh_token: refreshToken, grant_type: 'refresh_token' });
  return body.access_token;
}

export const revokeToken = (token) => postForm('Google revoke', 'https://oauth2.googleapis.com/revoke', { token });

const get = (what, path, accessToken) => call(what, `${GMAIL}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });

export const mailboxAddress = async (accessToken) => (await get('Gmail profile', '/profile', accessToken)).emailAddress;

/** Ids of every message matching a Gmail search, newest first. */
export async function searchMessages(accessToken, query) {
  const ids = [];
  let pageToken;
  do {
    const params = new URLSearchParams({ q: query, maxResults: '500', ...(pageToken ? { pageToken } : {}) });
    const page = await get('Gmail search', `/messages?${params}`, accessToken);
    ids.push(...(page.messages || []).map((m) => m.id));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return ids;
}

export const readMessage = (accessToken, id) => get('Gmail message', `/messages/${encodeURIComponent(id)}?format=full`, accessToken);
