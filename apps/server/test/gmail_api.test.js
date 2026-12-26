import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { GmailService, openToken, sealToken } from '../src/domain/gmailService.js';
import { gmailMessage } from './helpers/gmailMessage.js';

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Email capture (ADR 0094), with Google played by `google` below
describe('Gmail connection', () => {
  let app;
  let me;
  let other;
  let google;
  let calls;

  const signUp = async (tag) => {
    const res = await request(app).post('/api/auth/register').send({ email: `gmail_${tag}_${Date.now()}@example.com`, password: 'Password123!' });
    expect(res.status).toBe(201);
    return { id: res.body.data.user.id, auth: { Authorization: `Bearer ${res.body.data.token}` }, cookie: `bp_auth=${res.body.data.token}` };
  };
  const stateFor = async (user, from = 'app') => {
    const res = await request(app).post('/api/v1/gmail/connect').set(user.auth).send({ from });
    return new URL(res.body.data.url).searchParams.get('state');
  };
  const connect = async (user = me) => request(app).post('/api/v1/gmail/finish').set(user.auth).send({ code: 'c1', state: await stateFor(user) });
  const sync = async (user = me) => {
    await db.update(s.gmailConnections).set({ lastCheckedAt: null }).where(eq(s.gmailConnections.userId, user.id));
    return request(app).post('/api/v1/gmail/sync').set(user.auth).send({});
  };
  const pending = async (user = me) => (await request(app).get('/api/v1/detections').set(user.auth)).body.data.detections;
  const debit = (over = {}) => gmailMessage({ at: Date.now() + 1000, text: 'Rs.450.00 has been debited from account 1234 to VPA swiggy@ybl SWIGGY on 25-12-26. Your UPI transaction reference number is 634512987654.', ...over });

  beforeAll(async () => {
    config.google = { clientId: 'client-1', clientSecret: 'secret-1' };
    await ensureDatabaseInitialized();
    app = createApp({ userRequestsPerMinute: 100000 });
    me = await signUp('me');
    other = await signUp('other');
  });

  beforeEach(() => {
    calls = [];
    google = { token: () => reply({ access_token: 'at', refresh_token: 'rt-secret', scope: SCOPE }), email: 'me@gmail.com', messages: [] };
    vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
      const url = new URL(String(input));
      calls.push({ url, body: init.body ? Object.fromEntries(init.body) : null });
      if (url.pathname === '/token') return google.token();
      if (url.pathname === '/revoke') return reply({});
      if (url.pathname.endsWith('/profile')) return reply({ emailAddress: google.email });
      if (url.pathname.endsWith('/messages')) return google.search?.() ?? reply({ messages: google.messages.map((m) => ({ id: m.id })).reverse() });
      const found = google.messages.find((m) => url.pathname.endsWith(`/messages/${m.id}`));
      return found ? reply(found) : reply({ error: { status: 'NOT_FOUND' } }, 404);
    }));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    const ids = [me.id, other.id];
    await db.delete(s.gmailConnections).where(inArray(s.gmailConnections.userId, ids));
    await db.delete(s.detections).where(inArray(s.detections.userId, ids));
    await db.delete(s.userBanks).where(inArray(s.userBanks.userId, ids));
  });

  afterAll(async () => {
    config.google = { clientId: '', clientSecret: '' };
    await db.delete(s.users).where(inArray(s.users.id, [me.id, other.id]));
  });

  it('is off, and hidden, until the server has Google credentials', async () => {
    config.google.clientSecret = '';
    expect((await request(app).get('/api/v1/gmail').set(me.auth)).body.data).toMatchObject({ available: false, connected: false });
    expect((await request(app).post('/api/v1/gmail/connect').set(me.auth).send({})).status).toBe(503);
    config.google.clientSecret = 'secret-1';
  });

  it('needs a login, and asks Google for read-only access and nothing else', async () => {
    expect((await request(app).post('/api/v1/gmail/connect').send({})).status).toBe(401);
    const { url } = (await request(app).post('/api/v1/gmail/connect').set(me.auth).send({ from: 'web' })).body.data;
    const params = new URL(url).searchParams;
    expect(params.get('scope')).toBe(SCOPE);
    expect(params.get('redirect_uri')).toMatch(/\/api\/v1\/gmail\/callback$/);
  });

  it('connects from the app, and never shows or stores the token in the clear', async () => {
    const res = await connect();
    expect(res.body.data).toMatchObject({ connected: true, email: 'me@gmail.com', needsReconnect: false });
    expect(JSON.stringify(res.body)).not.toContain('rt-secret');
    const [row] = await db.select().from(s.gmailConnections).where(eq(s.gmailConnections.userId, me.id));
    expect(row.refreshTokenEnc).not.toContain('rt-secret');
    expect(openToken(me.id, row.refreshTokenEnc)).toBe('rt-secret');
    expect(() => openToken(other.id, row.refreshTokenEnc)).toThrow();
  });

  it("refuses to finish someone else's sign-in, in the app and in the browser", async () => {
    const inApp = await request(app).post('/api/v1/gmail/finish').set(other.auth).send({ code: 'c1', state: await stateFor(me) });
    expect(inApp.status).toBe(400);
    const state = await stateFor(me, 'web');
    for (const cookie of [other.cookie, '']) {
      const res = await request(app).get('/api/v1/gmail/callback').query({ code: 'c1', state }).set('Cookie', cookie);
      expect(res.headers.location).toBe('/?gmail=failed');
    }
    expect(calls).toHaveLength(0);
    expect((await request(app).post('/api/v1/gmail/finish').set(me.auth).send({ code: 'c1', state: 'nonsense' })).status).toBe(400);
  });

  it('connects from the browser with the login cookie', async () => {
    const res = await request(app).get('/api/v1/gmail/callback').query({ code: 'c1', state: await stateFor(me, 'web') }).set('Cookie', me.cookie);
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe('/?gmail=connected');
    expect((await request(app).get('/api/v1/gmail').set(me.auth)).body.data.connected).toBe(true);
  });

  it('hands the code to the Android app instead of using it', async () => {
    const res = await request(app).get('/api/v1/gmail/callback').query({ code: '"><script>x', state: await stateFor(me) });
    expect(res.text).toContain('budgetplanner://gmail?code=');
    expect(res.text).not.toContain('<script>');
    expect(calls).toHaveLength(0);
  });

  it('does not connect when the read permission was unticked', async () => {
    google.token = () => reply({ access_token: 'at', refresh_token: 'rt', scope: '' });
    const res = await connect();
    expect(res.status).toBe(400);
    expect((await request(app).get('/api/v1/gmail').set(me.auth)).body.data.connected).toBe(false);
  });

  it('puts a payment in the review list once, and moves no money', async () => {
    await connect();
    google.messages = [debit()];
    expect((await sync()).body.data.added).toBe(1);
    expect((await sync()).body.data.added).toBe(0);
    const list = await pending();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ source: 'gmail', status: 'pending', amount: 45000, counterparty: 'SWIGGY' });
    expect(await db.select().from(s.transactions).where(eq(s.transactions.userId, me.id))).toHaveLength(0);
  });

  it('does not bring back an ignored one', async () => {
    await connect();
    google.messages = [debit()];
    await sync();
    const [d] = await pending();
    await request(app).post(`/api/v1/detections/${d.id}/ignore`).set(me.auth).send({});
    expect((await sync()).body.data.added).toBe(0);
    expect(await pending()).toHaveLength(0);
  });

  it('folds into the SMS of the same payment, but keeps another payment of the same amount', async () => {
    await connect();
    const at = Date.now();
    await request(app).post('/api/v1/detections').set(me.auth).send({
      source: 'sms', direction: 'debit', amount: 45000, receivedAt: new Date(at).toISOString(), bankCode: 'HDFC', last4: '1234', counterparty: 'SWIGGY', snippet: 'x'
    });
    const text = 'Rs.450.00 has been debited from account 1234 to VPA swiggy@ybl SWIGGY on 25-12-26.';
    google.messages = [debit({ at: at + 1000, text }), debit({ at: at + 60_000, text })];
    expect((await sync()).body.data.added).toBe(1); // the first has its SMS; the second one's SMS was missed
    expect((await pending()).map((d) => d.source).sort()).toEqual(['gmail', 'sms']);
  });

  it('skips mail from before connecting, unsigned mail and banks the user turned down', async () => {
    await request(app).put('/api/v1/capture/banks').set(me.auth).send({ banks: [{ bankCode: 'SBI', status: 'ignored' }] });
    await connect();
    google.messages = [debit({ at: Date.now() - 60_000 }), debit({ auth: null })];
    expect((await sync()).body.data.added).toBe(0);
    const query = calls.find((c) => c.url.pathname.endsWith('/messages')).url.searchParams.get('q');
    expect(query).toContain('hdfcbank.net');
    expect(query).not.toContain('sbi.co.in');
    expect(query).toMatch(/ after:\d{10}$/);
  });

  it('checks at most once in 30 seconds', async () => {
    await connect();
    await request(app).post('/api/v1/gmail/sync').set(me.auth).send({});
    calls.length = 0;
    await request(app).post('/api/v1/gmail/sync').set(me.auth).send({});
    expect(calls).toHaveLength(0);
  });

  it('asks to connect again when Google refuses the token, and carries on after', async () => {
    await connect();
    const ok = google.token;
    google.token = () => reply({ error: 'invalid_grant' }, 400);
    expect((await sync()).body.data).toMatchObject({ connected: true, needsReconnect: true });
    google.token = ok;
    google.messages = [debit()];
    expect((await connect()).body.data.needsReconnect).toBe(false);
    expect((await sync()).body.data.added).toBe(1);
  });

  it('stays connected through a Google outage and reads the missed mail next time', async () => {
    await connect();
    google.messages = [debit()];
    google.search = () => reply({ error: { status: 'UNAVAILABLE' } }, 503);
    expect((await sync()).status).toBe(502);
    google.search = null;
    expect((await sync()).body.data).toMatchObject({ added: 1, needsReconnect: false });
  });

  it('disconnects: the token is deleted here and cancelled at Google', async () => {
    await connect();
    const res = await request(app).delete('/api/v1/gmail').set(me.auth);
    expect(res.body.data.connected).toBe(false);
    expect(calls.at(-1)).toMatchObject({ body: { token: 'rt-secret' } });
    expect(await db.select().from(s.gmailConnections).where(eq(s.gmailConnections.userId, me.id))).toHaveLength(0);
  });

  it('checks everyone in the daily job, and one failure does not stop the rest', async () => {
    await connect(me);
    await db.insert(s.gmailConnections).values({ userId: other.id, email: 'o@gmail.com', refreshTokenEnc: sealToken(me.id, 'not theirs') });
    google.messages = [debit()];
    await GmailService.syncAll();
    expect(await pending(me)).toHaveLength(1);
    expect((await request(app).get('/api/v1/gmail').set(other.auth)).body.data.needsReconnect).toBe(true);
  });
});
