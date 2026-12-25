import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool, runMigrations, readSchemaState, syncEmailCodesSchema } from '../src/db/index.js';
import { mailer } from '../src/services/mailer.js';
import { dropExpiredCodes } from '../src/services/emailCodes.js';

const password = 'Password123!';
const data = (res) => res.body.data || res.body;
const errorOf = (res) => res.body.error?.message || res.body.error;
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe('Email codes and password changes', () => {
  let app;
  let sent;
  let n = 0;
  const newEmail = (name = 'codes') => `${name}_${Date.now()}_${n++}@example.com`;
  const post = (path, body, headers = {}) => request(app).post(`/api/auth${path}`).set(headers).send(body);
  const codeIn = (mail) => mail.text.match(/^(\d{6}) is your/)?.[1];
  const lastCode = () => codeIn(sent.at(-1));
  const otherThan = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  const signUp = async (email = newEmail()) => {
    expect((await post('/register', { email, password, emailCode: true })).status).toBe(202);
    const res = await post('/register/confirm', { email, password, code: lastCode() });
    expect(res.status).toBe(201);
    return { email, id: data(res).user.id, token: data(res).token };
  };
  const login = (email, pass = password) => post('/login', { email, password: pass });
  const signedIn = async (token) => (await request(app).get('/api/settings').set(bearer(token))).status === 200;

  beforeAll(async () => {
    await runMigrations();
    app = createApp();
  });
  beforeEach(() => {
    sent = [];
    vi.spyOn(mailer, 'enabled').mockReturnValue(true);
    vi.spyOn(mailer, 'send').mockImplementation(async (mail) => { sent.push(mail); });
  });
  afterEach(() => vi.restoreAllMocks());

  it('creates the account only once the code is typed back', async () => {
    const email = newEmail();
    const start = await post('/register', { email: ` ${email.toUpperCase()} `, password, emailCode: true });
    expect(start.status).toBe(202);
    expect(data(start)).toEqual({ codeSent: true });
    expect(sent[0].to).toBe(email);
    expect((await login(email)).status).toBe(401);

    expect((await post('/register/confirm', { email, password, code: otherThan(lastCode()) })).status).toBe(400);
    const done = await post('/register/confirm', { email, password, code: lastCode() });
    expect(done.status).toBe(201);
    expect(data(done).user).toMatchObject({ email, emailVerified: true });
    expect(await signedIn(data(done).token)).toBe(true);
    // Used up
    expect((await post('/register/confirm', { email, password, code: lastCode() })).status).toBe(400);
  });

  it('gives the same answer for an email that has an account, and tells only its inbox', async () => {
    const { email } = await signUp();
    const [taken, free] = [
      await post('/register', { email, password: 'Another123!', emailCode: true }),
      await post('/register', { email: newEmail(), password, emailCode: true })
    ];
    expect([taken.status, data(taken)]).toEqual([free.status, data(free)]);
    const mail = sent.find((m) => m.subject.includes('already have'));
    expect(mail.to).toBe(email);
    expect(mail.text).not.toMatch(/\d{6}/);

    const [known, unknown] = [await post('/password/forgot', { email }), await post('/password/forgot', { email: newEmail() })];
    expect([known.status, data(known)]).toEqual([unknown.status, data(unknown)]);
    expect(codeIn(sent.at(-2))).toBeTruthy();
    expect(codeIn(sent.at(-1))).toBeUndefined();
  });

  it('asks an app without a code screen to update, and creates nothing', async () => {
    const email = newEmail();
    const res = await post('/register', { email, password });
    expect(res.status).toBe(400);
    expect(errorOf(res)).toMatch(/Update the app/);
    expect(sent).toHaveLength(0);
  });

  it('signs up without a code while the server cannot send email', async () => {
    mailer.enabled.mockReturnValue(false);
    const res = await post('/register', { email: newEmail(), password, emailCode: true });
    expect(res.status).toBe(201);
    expect(data(res).user.emailVerified).toBe(false);
    expect((await post('/password/forgot', { email: newEmail() })).status).toBe(503);
  });

  it('stops after five wrong tries, also when they arrive together', async () => {
    const email = newEmail();
    await post('/register', { email, password, emailCode: true });
    const code = lastCode();
    await Promise.all(Array.from({ length: 5 }, () => post('/register/confirm', { email, password, code: otherThan(code) })));
    expect((await post('/register/confirm', { email, password, code })).status).toBe(400);
    // A new code starts again
    await post('/register', { email, password, emailCode: true });
    expect((await post('/register/confirm', { email, password, code: lastCode() })).status).toBe(201);
  });

  it('refuses an expired code, and keeps only a hash of it', async () => {
    const email = newEmail();
    await post('/register', { email, password, emailCode: true });
    const { rows } = await pool.query('SELECT * FROM email_codes WHERE key = $1', [`signup:${email}`]);
    expect(JSON.stringify(rows[0])).not.toContain(lastCode());
    await pool.query("UPDATE email_codes SET expires_at = now() - interval '1 second' WHERE key = $1", [`signup:${email}`]);
    expect((await post('/register/confirm', { email, password, code: lastCode() })).status).toBe(400);
    await dropExpiredCodes();
    expect((await pool.query('SELECT 1 FROM email_codes WHERE key = $1', [`signup:${email}`])).rows).toHaveLength(0);
  });

  it('a code for one thing does not work for another', async () => {
    const { email } = await signUp();
    await post('/password/forgot', { email });
    expect((await post('/register/confirm', { email, password, code: lastCode() })).status).toBe(400);
  });

  it('resets a forgotten password and signs out every earlier login', async () => {
    const user = await signUp();
    await post('/password/forgot', { email: user.email });
    const code = lastCode();
    expect((await post('/password/reset', { email: user.email, password: 'short', code })).status).toBe(400);
    const res = await post('/password/reset', { email: user.email, password: 'NewPassword1!', code });
    expect(res.status).toBe(200);
    expect(await signedIn(user.token)).toBe(false);
    expect(await signedIn(data(res).token)).toBe(true);
    expect((await login(user.email)).status).toBe(401);
    expect((await login(user.email, 'NewPassword1!')).status).toBe(200);
  });

  it('changes the password with the current one, and keeps only this device signed in', async () => {
    const user = await signUp();
    const other = data(await login(user.email)).token;
    const change = (body) => post('/password/change', body, bearer(user.token));
    // Not a 401, which would sign the app out
    expect((await change({ currentPassword: 'wrong', newPassword: 'NewPassword1!' })).status).toBe(400);
    expect((await change({ currentPassword: password, newPassword: 'a'.repeat(73) })).status).toBe(400);
    expect((await post('/password/change', { currentPassword: password, newPassword: 'NewPassword1!' })).status).toBe(401);
    expect(await signedIn(other)).toBe(true);

    const res = await change({ currentPassword: password, newPassword: 'NewPassword1!' });
    expect(res.status).toBe(200);
    expect(await signedIn(other)).toBe(false);
    expect(await signedIn(user.token)).toBe(false);
    expect(await signedIn(data(res).token)).toBe(true);
    expect((await login(user.email, 'NewPassword1!')).status).toBe(200);
  });

  it('stops SMS capture on other phones with the logins, but not on the phone that changed the password', async () => {
    const user = await signUp();
    const phone = async () => data(await request(app).post('/api/v1/capture/tokens').set(bearer(user.token)).send({ deviceName: 'Phone' }));
    const captures = async ({ token }) => (await request(app).get('/api/v1/capture/templates').set(bearer(token))).status === 200;
    const [mine, lost] = [await phone(), await phone()];
    expect([await captures(mine), await captures(lost)]).toEqual([true, true]);

    const changed = await post('/password/change',
      { currentPassword: password, newPassword: 'NewPassword1!', captureTokenId: mine.id }, bearer(user.token));
    expect(changed.status).toBe(200);
    expect([await captures(mine), await captures(lost)]).toEqual([true, false]);

    // From the web, or an id that isn't one: every phone stops
    await post('/password/change', { currentPassword: 'NewPassword1!', newPassword: password, captureTokenId: 'x' }, bearer(data(changed).token));
    expect(await captures(mine)).toBe(false);
  });

  it('stops SMS capture on every phone after a reset', async () => {
    const user = await signUp();
    const phone = data(await request(app).post('/api/v1/capture/tokens').set(bearer(user.token)).send({ deviceName: 'Phone' }));
    await post('/password/forgot', { email: user.email });
    expect((await post('/password/reset', { email: user.email, password: 'NewPassword1!', code: lastCode() })).status).toBe(200);
    expect((await request(app).get('/api/v1/capture/templates').set(bearer(phone.token))).status).toBe(401);
  });

  it('gives the web its new login after a password change only as the cookie', async () => {
    const user = await signUp();
    const res = await post('/password/change', { currentPassword: password, newPassword: 'NewPassword1!' },
      { Cookie: `bp_auth=${user.token}`, 'X-Requested-With': 'fetch' });
    expect(data(res).token).toBeUndefined();
    expect(res.headers['set-cookie'][0]).toMatch(/^bp_auth=.+HttpOnly/i);
  });

  it('moves the account to a new email once its code is typed, and tells the old one', async () => {
    const user = await signUp();
    const next = newEmail('moved');
    const ask = (body) => post('/email/change', body, bearer(user.token));
    expect((await ask({ newEmail: next, password: 'wrong' })).status).toBe(400);
    expect((await ask({ newEmail: 'nope', password })).status).toBe(400);
    expect((await ask({ newEmail: next, password })).status).toBe(202);
    expect(sent.at(-1).to).toBe(next);
    const code = lastCode();
    expect((await login(user.email)).status).toBe(200);

    const stranger = await signUp();
    expect((await post('/email/confirm', { code }, bearer(stranger.token))).status).toBe(400);
    const res = await post('/email/confirm', { code }, bearer(user.token));
    expect(res.status).toBe(200);
    expect(data(res).user).toMatchObject({ id: user.id, email: next, emailVerified: true });
    expect(sent.at(-1).to).toBe(user.email);
    expect((await login(user.email)).status).toBe(401);
    expect((await login(next)).status).toBe(200);
    expect(await signedIn(user.token)).toBe(true);
  });

  it("does not move an account to someone else's email, or say that it is taken", async () => {
    const [user, holder] = [await signUp(), await signUp()];
    const res = await post('/email/change', { newEmail: holder.email, password }, bearer(user.token));
    expect(res.status).toBe(202);
    expect(codeIn(sent.at(-1))).toBeUndefined();

    // Taken between the code and its confirmation
    const next = newEmail('race');
    await post('/email/change', { newEmail: next, password }, bearer(user.token));
    const code = lastCode();
    await signUp(next);
    expect((await post('/email/confirm', { code }, bearer(user.token))).status).toBe(409);
  });

  it('confirms the email an older account already has', async () => {
    mailer.enabled.mockReturnValue(false);
    const email = newEmail('older');
    const { token } = data(await post('/register', { email, password }));
    mailer.enabled.mockReturnValue(true);
    await post('/email/change', { newEmail: email, password }, bearer(token));
    const res = await post('/email/confirm', { code: lastCode() }, bearer(token));
    expect(data(res).user).toMatchObject({ email, emailVerified: true });
    expect(sent).toHaveLength(1);
    expect(data(await request(app).get('/api/auth/me').set(bearer(token))).user.emailVerified).toBe(true);
  });

  it('says so when the email could not be sent, without logging the address', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const email = newEmail();
    mailer.send.mockRejectedValue(Object.assign(new Error(`rejected ${email}`), { code: 'EENVELOPE', responseCode: 550 }));
    expect((await post('/register', { email, password, emailCode: true })).status).toBe(502);
    expect(JSON.stringify(log.mock.calls)).not.toContain(email);
  });

  it('adds the table and column to a database from before', async () => {
    await pool.query('ALTER TABLE users DROP COLUMN email_verified_at; DROP TABLE email_codes');
    expect((await readSchemaState()).has_email_codes).toBe(false);
    await syncEmailCodesSchema();
    const state = await readSchemaState();
    expect([state.has_email_codes, state.has_table_without_rls]).toEqual([true, false]);
  });

  it('limits how many requests one user can send in a minute, not everyone', async () => {
    const [busy, calm] = [await signUp(), await signUp()];
    const small = createApp({ userRequestsPerMinute: 3 });
    const get = (token) => request(small).get('/api/settings').set(bearer(token)).then((r) => r.status);
    expect([await get(busy.token), await get(busy.token), await get(busy.token), await get(busy.token)]).toEqual([200, 200, 200, 429]);
    expect(await get(calm.token)).toBe(200);
  });
});
