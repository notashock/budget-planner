import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool, readSchemaState, runMigrations, syncGoogleSignInSchema } from '../src/db/index.js';
import { mailer } from '../src/services/mailer.js';
import { challengeOf, googleSignIn, readIdToken } from '../src/services/googleSignIn.js';

const password = 'Password123!';
const data = (res) => res.body.data || res.body;
const errorOf = (res) => res.body.error?.message || res.body.error;
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe('Continue with Google', () => {
  let app;
  let sent;
  let n = 0;
  const id = () => `${Date.now()}${n++}`;
  const newGoogle = (over = {}) => { const x = id(); return { sub: `sub-${x}`, email: `g${x}@gmail.com`, ownsEmail: true, ...over }; };
  const post = (path, body, headers = {}) => request(app).post(`/api/auth${path}`).set(headers).send(body);
  const codeIn = (mail) => mail.text.match(/^(\d{6}) is your/)?.[1];

  beforeAll(async () => {
    await runMigrations();
    app = createApp();
  });
  beforeEach(() => {
    sent = [];
    config.googleSignIn = { clientId: 'client', clientSecret: 'secret' };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(mailer, 'enabled').mockReturnValue(true);
    vi.spyOn(mailer, 'send').mockImplementation(async (mail) => { sent.push(mail); });
    vi.spyOn(googleSignIn, 'identity');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    config.googleSignIn = { clientId: '', clientSecret: '' };
  });

  const verifier = 'v'.repeat(43);
  /** Android's whole trip through Google as `google`. */
  const viaApp = async (google, { path = '/google/start', headers } = {}) => {
    googleSignIn.identity.mockResolvedValueOnce(google);
    const begun = await post(path, { from: 'app', challenge: challengeOf(verifier) }, headers);
    expect(begun.status).toBe(200);
    const state = new URL(data(begun).url).searchParams.get('state');
    return post('/google/finish', { code: 'c', state, verifier }, headers);
  };
  /** An account with a password. `verified`: through an emailed code. */
  const signUp = async (email, verified = true) => {
    mailer.enabled.mockReturnValue(verified);
    let res = await post('/register', { email, password, emailCode: true });
    if (verified) res = await post('/register/confirm', { email, password, code: codeIn(sent.at(-1)) });
    mailer.enabled.mockReturnValue(true);
    expect(res.status).toBe(201);
    return { email, id: data(res).user.id, token: data(res).token };
  };
  const connect = (user, google) => viaApp(google, { path: '/google/connect', headers: bearer(user.token) });

  it('stays hidden until the server is set up', async () => {
    config.googleSignIn = { clientId: 'client', clientSecret: '' };
    expect(data(await request(app).get('/api/auth/google'))).toEqual({ available: false });
    expect((await post('/google/start', {})).status).toBe(503);
  });

  it('makes a confirmed account without a password, and finds it again', async () => {
    const google = newGoogle();
    const first = await viaApp(google);
    expect(first.status).toBe(200);
    expect(data(first).user).toMatchObject({ email: google.email, emailVerified: true, hasPassword: false, google: { available: true, email: google.email } });
    expect((await request(app).get('/api/settings').set(bearer(data(first).token))).status).toBe(200);
    // Google's id is what counts, even when the address there has changed
    expect(data(await viaApp({ ...google, email: `new-${google.email}` })).user.id).toBe(data(first).user.id);
    // No password opens it
    expect((await post('/login', { email: google.email, password })).status).toBe(401);
  });

  it('signs in on the web through the cookie only, and never without it', async () => {
    const web = { 'X-Requested-With': 'BudgetApp' };
    const agent = request.agent(app);
    const begun = await agent.post('/api/auth/google/start').set(web).send({});
    const url = new URL(data(begun).url);
    expect(url.searchParams.get('scope')).toBe('openid email');
    const state = url.searchParams.get('state');
    const back = await agent.get('/api/auth/google/callback').query({ code: 'c', state });
    expect(back.status).toBe(303);
    expect(back.headers.location).toMatch(/^\/#google\?code=c&state=/);

    // The same link opened in someone else's browser
    expect((await post('/google/finish', { code: 'c', state, verifier }, web)).status).toBe(400);
    expect(googleSignIn.identity).not.toHaveBeenCalled();

    googleSignIn.identity.mockResolvedValueOnce(newGoogle());
    const done = await agent.post('/api/auth/google/finish').set(web).send({ code: 'c', state });
    expect(done.status).toBe(200);
    expect(data(done).token).toBeUndefined();
    expect((await agent.get('/api/settings')).status).toBe(200);
  });

  it('hands the code back to the Android app, which needs its own secret to use it', async () => {
    const begun = await post('/google/start', { from: 'app', challenge: challengeOf(verifier) });
    const state = new URL(data(begun).url).searchParams.get('state');
    const page = await request(app).get('/api/auth/google/callback').query({ code: 'c', state });
    expect(page.text).toContain('budgetplanner://signin?code=c');
    expect(errorOf(await post('/google/finish', { code: 'c', state, verifier: 'w'.repeat(43) }))).toMatch(/expired/);
    expect(errorOf(await post('/google/finish', { code: '', state, verifier }))).toMatch(/cancelled/);
    expect((await post('/google/start', { from: 'app' })).status).toBe(400);
    googleSignIn.identity.mockRejectedValueOnce(new Error('Google answered 400 invalid_grant'));
    expect((await post('/google/finish', { code: 'c', state, verifier })).status).toBe(502);
  });

  it('joins a confirmed account with the same email, tells its inbox, and keeps the password', async () => {
    const google = newGoogle();
    const user = await signUp(google.email);
    const res = await viaApp(google);
    expect(data(res).user).toMatchObject({ id: user.id, hasPassword: true, google: { email: google.email } });
    expect(sent.at(-1)).toMatchObject({ to: google.email, subject: expect.stringContaining('Google sign-in was added') });
    expect((await post('/login', { email: google.email, password })).status).toBe(200);
  });

  it('asks for the password when the account or the Google address was never confirmed', async () => {
    for (const [verified, ownsEmail] of [[false, true], [true, false]]) {
      const google = newGoogle({ ownsEmail });
      const user = await signUp(google.email, verified);
      const res = data(await viaApp(google));
      expect(res).toMatchObject({ needsPassword: true, email: google.email });
      expect(res.token).toBeUndefined();
      // The ticket is not a login
      expect((await request(app).get('/api/settings').set(bearer(res.ticket))).status).toBe(401);
      expect((await post('/google/link', { ticket: res.ticket, password: 'Wrong123!' })).status).toBe(400);
      const linked = data(await post('/google/link', { ticket: res.ticket, password }));
      expect(linked.user).toMatchObject({ id: user.id, emailVerified: true, google: { email: google.email } });
      expect(linked.token).toBeTruthy();
      expect(data(await viaApp(google)).user.id).toBe(user.id);
    }
    expect((await post('/google/link', { ticket: 'x', password })).status).toBe(400);
  });

  it('makes no account for an address Google does not run', async () => {
    expect(errorOf(await viaApp(newGoogle({ ownsEmail: false })))).toMatch(/with a password|and a password/);
  });

  it('refuses a second Google account for the same email', async () => {
    const google = newGoogle();
    await viaApp(google);
    expect((await viaApp({ ...google, sub: `other-${google.sub}` })).status).toBe(409);
  });

  describe('from an existing account', () => {
    it('connects the same address at once, and disconnects', async () => {
      const google = newGoogle();
      const user = await signUp(google.email, false);
      const res = await connect(user, google);
      expect(data(res)).toMatchObject({ user: { id: user.id, emailVerified: true, google: { email: google.email } } });
      const off = await request(app).delete('/api/auth/google').set(bearer(user.token));
      expect(data(off).user.google.email).toBeNull();
    });

    it('connects another address only with the password, then signs in with it', async () => {
      const google = newGoogle();
      const user = await signUp(`p${id()}@example.com`);
      const asked = data(await connect(user, google));
      expect(asked).toMatchObject({ needsPassword: true, email: user.email });
      await post('/google/link', { ticket: asked.ticket, password });
      expect(data(await viaApp(google)).user).toMatchObject({ id: user.id, email: user.email });
      // Already in use: not for a second account
      const other = await signUp(`q${id()}@example.com`);
      expect((await connect(other, google)).status).toBe(409);
      expect((await connect(user, newGoogle())).status).toBe(409);
      // Whoever had the old password loses a Google account under another address too
      await post('/password/forgot', { email: user.email });
      const reset = await post('/password/reset', { email: user.email, password, code: codeIn(sent.at(-1)) });
      expect(data(reset).user.google.email).toBeNull();
    });

    it('must be finished by the account that started it, still signed in', async () => {
      const [a, b] = [await signUp(`a${id()}@example.com`), await signUp(`b${id()}@example.com`)];
      const begun = await post('/google/connect', { from: 'app', challenge: challengeOf(verifier) }, bearer(a.token));
      const state = new URL(data(begun).url).searchParams.get('state');
      for (const headers of [{}, bearer(b.token)]) {
        expect((await post('/google/finish', { code: 'c', state, verifier }, headers)).status).toBe(400);
      }
      expect((await post('/google/connect', {})).status).toBe(401);
      await post('/logout-everywhere', {}, bearer(a.token));
      expect((await request(app).delete('/api/auth/google').set(bearer(a.token))).status).toBe(401);
    });
  });

  it('lets an account without a password set one with a code, then disconnect', async () => {
    const google = newGoogle();
    const { token } = data(await viaApp(google));
    const auth = bearer(token);
    expect(errorOf(await request(app).delete('/api/auth/google').set(auth))).toBe('Set a password first');
    expect(errorOf(await post('/email/change', { newEmail: `x${id()}@example.com`, password: '' }, auth))).toBe('Set a password first');
    expect((await post('/password/change', { newPassword: password, code: '000000' }, auth)).status).toBe(400);
    await post('/password/forgot', { email: google.email });
    const set = await post('/password/change', { newPassword: password, code: codeIn(sent.at(-1)) }, auth);
    expect(data(set).user).toMatchObject({ hasPassword: true, google: { email: google.email } });
    expect((await post('/login', { email: google.email, password })).status).toBe(200);
    expect((await request(app).delete('/api/auth/google').set(bearer(data(set).token))).status).toBe(200);
  });

  it('reads an ID token only when it is for this app and this sign-in', () => {
    const claims = { iss: 'https://accounts.google.com', aud: 'client', exp: Date.now() / 1000 + 60, nonce: 'n', sub: '1', email: 'A@Gmail.com', email_verified: true };
    const token = (over) => `h.${Buffer.from(JSON.stringify({ ...claims, ...over })).toString('base64url')}.s`;
    expect(readIdToken(token(), 'n')).toEqual({ sub: '1', email: 'a@gmail.com', ownsEmail: true });
    expect(readIdToken(token({ email: 'a@work.com', hd: 'work.com' }), 'n').ownsEmail).toBe(true);
    expect(readIdToken(token({ email: 'a@work.com' }), 'n').ownsEmail).toBe(false);
    expect(readIdToken(token({ email_verified: false }), 'n').ownsEmail).toBe(false);
    for (const bad of [{ iss: 'https://evil.test' }, { aud: 'other' }, { exp: 1 }, { nonce: 'm' }, { sub: '' }, { email: undefined }]) {
      expect(() => readIdToken(token(bad), 'n')).toThrow();
    }
  });

  it('adds its columns to an older database', async () => {
    await pool.query('ALTER TABLE users DROP COLUMN google_sub');
    expect((await readSchemaState()).has_google_sign_in).toBe(false);
    await syncGoogleSignInSchema();
    await syncGoogleSignInSchema();
    expect((await readSchemaState()).has_google_sign_in).toBe(true);
  });
});
