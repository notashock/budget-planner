import crypto from 'crypto';
import { config } from '../config.js';

// The two Google calls "Continue with Google" makes (ADR 0107): its sign-in page, and trading the
// code that comes back for who signed in. Only the address is asked for, and no token is kept.

const TIMEOUT_MS = 10_000;
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** What a secret looks like from outside: the PKCE challenge of a verifier. */
export const challengeOf = (verifier) => crypto.createHash('sha256').update(String(verifier)).digest('base64url');

export function signInUrl({ state, challenge, redirectUri }) {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: config.googleSignIn.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    nonce: challenge,
    prompt: 'select_account',
    state
  })}`;
}

/** The claims inside an ID token, checked to be for this app and this sign-in. */
export function readIdToken(idToken, nonce) {
  const claims = JSON.parse(Buffer.from(String(idToken).split('.')[1] || '', 'base64url').toString('utf8'));
  const valid = ISSUERS.includes(claims.iss) && claims.aud === config.googleSignIn.clientId
    && claims.exp * 1000 > Date.now() && claims.nonce === nonce && typeof claims.sub === 'string' && claims.sub
    && typeof claims.email === 'string';
  if (!valid) throw new Error('ID token does not match this sign-in');
  const email = claims.email.trim().toLowerCase();
  return {
    sub: claims.sub,
    email,
    // Google runs this mailbox, so signing in proves it is theirs today. For any other address Google
    // only checked it once, maybe long ago.
    ownsEmail: claims.email_verified === true && (email.endsWith('@gmail.com') || Boolean(claims.hd))
  };
}

export const googleSignIn = {
  /** Who signed in. The token comes straight from Google over TLS, so its signature needs no check. */
  async identity({ code, verifier, redirectUri }) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.googleSignIn.clientId,
        client_secret: config.googleSignIn.clientSecret,
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Google answered ${res.status} ${typeof body.error === 'string' ? body.error : ''}`.trim());
    return readIdToken(body.id_token, challengeOf(verifier));
  }
};
