import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, pool, ensureDatabaseInitialized, syncProfilesSchema } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// Profiles and following (ADR 0094): a follower sees only the money between the two people,
// and only once the other person accepted and marked which records are about them.
describe('Profiles and following', () => {
  let app;
  const stamp = Date.now().toString(36);
  const people = {};

  const call = (who, method, path, body) => {
    const req = request(app)[method](`/api/v1${path}`).set(people[who].auth);
    return body === undefined ? req : req.send(body);
  };
  const overview = async (who) => (await call(who, 'get', '/profile')).body.data;
  const handleOf = (who) => `${who}_${stamp}`;
  const lend = async (who, personName, direction, amount) => {
    const res = await call(who, 'post', '/person-funds', {
      personName, direction, amount, date: '2026-12-01', accountId: people[who].accountId, note: 'private note'
    });
    expect(res.status).toBe(201);
    return res.body.data.id;
  };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    await syncProfilesSchema(); // safe to run again
    app = createApp();
    for (const who of ['asha', 'ravi', 'meena']) {
      const reg = await request(app).post('/api/auth/register')
        .send({ email: `follow_${who}_${stamp}@example.com`, password: 'Password123!' });
      people[who] = { id: reg.body.data.user.id, auth: { Authorization: `Bearer ${reg.body.data.token}` } };
      const acc = await call(who, 'post', '/accounts', { name: 'Main', type: 'bank', openingBalance: 5000000, isPrimary: true });
      people[who].accountId = acc.body.data.id;
    }
  });

  afterAll(async () => {
    await db.delete(s.users).where(inArray(s.users.id, Object.values(people).map((p) => p.id)));
  });

  it('needs a profile first, with a username nobody else has', async () => {
    expect(await overview('asha')).toEqual({ profile: null, following: [], followers: [] });
    expect((await call('asha', 'post', '/follows', { handle: 'whoever' })).status).toBe(400);

    for (const handle of ['ab', '1abc', 'has space', 'a'.repeat(21), '', null, 7]) {
      expect((await call('asha', 'put', '/profile', { name: 'Asha', handle })).status, String(handle)).toBe(400);
    }
    expect((await call('asha', 'put', '/profile', { name: ' \u202e ', handle: handleOf('asha') })).status).toBe(400);

    const saved = await call('asha', 'put', '/profile', { name: ' Asha ', handle: `@${handleOf('asha').toUpperCase()}` });
    expect(saved.status).toBe(200);
    expect(saved.body.data.profile).toEqual({ name: 'Asha', handle: handleOf('asha') });

    const taken = await call('ravi', 'put', '/profile', { name: 'Ravi', handle: handleOf('asha') });
    expect(taken.status).toBe(409);
    expect((await call('ravi', 'put', '/profile', { name: 'Ravi', handle: handleOf('ravi') })).status).toBe(200);
    expect((await call('meena', 'put', '/profile', { name: 'Meena', handle: handleOf('meena') })).status).toBe(200);
  });

  it('finds people by their exact username only', async () => {
    expect((await call('asha', 'post', '/follows', { handle: handleOf('rav') })).status).toBe(404);
    expect((await call('asha', 'post', '/follows', { handle: `follow_ravi_${stamp}@example.com` })).status).toBe(404);
    expect((await call('asha', 'post', '/follows', { handle: handleOf('asha') })).status).toBe(400);
  });

  let followId;
  let lentId;
  let heldId;

  it('a request shows no money, and only the followed person can accept it', async () => {
    lentId = await lend('ravi', 'Asha from work', 'lent', 200000);
    heldId = await lend('ravi', 'Asha from work', 'held', 50000);
    await lend('ravi', 'Someone else', 'lent', 999900);

    const res = await call('asha', 'post', '/follows', { handle: `@${handleOf('ravi')}` });
    await call('asha', 'post', '/follows', { handle: handleOf('ravi') });
    expect(res.body.data.following).toHaveLength(1);
    expect((await overview('asha')).following).toEqual([
      { id: res.body.data.following[0].id, status: 'pending', name: 'Ravi', handle: handleOf('ravi'), money: null }
    ]);
    followId = res.body.data.following[0].id;

    expect((await call('asha', 'post', `/follows/${followId}/accept`)).status).toBe(404);
    expect((await call('meena', 'post', `/follows/${followId}/accept`)).status).toBe(404);
    expect((await call('meena', 'delete', `/follows/${followId}`)).status).toBe(404);
    expect((await call('ravi', 'put', `/follows/${followId}/records`, { personFundIds: [lentId] })).status).toBe(400);

    const accepted = await call('ravi', 'post', `/follows/${followId}/accept`);
    expect(accepted.body.data.followers).toEqual([
      { id: followId, status: 'accepted', name: 'Asha', handle: handleOf('asha'), personFundIds: [] }
    ]);
    // Accepted, but Ravi has not said which records are Asha's
    expect((await overview('asha')).following[0].money).toBeNull();
  });

  it('only the owner marks records, and only their own', async () => {
    const ashas = await lend('asha', 'Ravi', 'held', 1000);
    expect((await call('asha', 'put', `/follows/${followId}/records`, { personFundIds: [lentId] })).status).toBe(404);
    expect((await call('ravi', 'put', `/follows/${followId}/records`, { personFundIds: [ashas] })).status).toBe(404);
    for (const personFundIds of [undefined, 'x', ['x'], [null]]) {
      expect((await call('ravi', 'put', `/follows/${followId}/records`, { personFundIds })).status).toBe(400);
    }
    const res = await call('ravi', 'put', `/follows/${followId}/records`, { personFundIds: [lentId, heldId] });
    expect(res.body.data.followers[0].personFundIds.sort()).toEqual([lentId, heldId].sort());
  });

  it('the follower sees the two amounts and nothing else', async () => {
    const res = await call('asha', 'get', '/profile');
    expect(res.body.data.following).toEqual([{
      id: followId, status: 'accepted', name: 'Ravi', handle: handleOf('ravi'),
      money: { owedToYou: 50000, owedByYou: 200000 }
    }]);
    const text = JSON.stringify(res.body);
    for (const secret of ['Asha from work', 'private note', 'Someone else', '9999', people.ravi.id, lentId, 'example.com']) {
      expect(text).not.toContain(secret);
    }
    // Ravi does not follow Asha, so sees nothing of Asha's records
    expect((await overview('ravi')).following).toEqual([]);
    expect((await call('asha', 'get', `/person-funds/${lentId}`)).status).toBe(404);
  });

  it('follows repayments, ignores plans, and never shows less than nothing', async () => {
    await call('ravi', 'post', `/person-funds/${lentId}/entries`, { flow: 'in', amount: 50000, date: '2026-12-02', accountId: people.ravi.accountId });
    await call('ravi', 'post', `/person-funds/${lentId}/entries`, { flow: 'in', amount: 20000, date: '2027-01-02', status: 'planned' });
    expect((await overview('asha')).following[0].money).toEqual({ owedToYou: 50000, owedByYou: 150000 });
    await call('ravi', 'post', `/person-funds/${heldId}/entries`, { flow: 'out', amount: 70000, date: '2026-12-02', allowExceed: true });
    expect((await overview('asha')).following[0].money).toEqual({ owedToYou: 0, owedByYou: 150000 });
  });

  it('a record marked for another follower moves to them', async () => {
    const asked = await call('meena', 'post', '/follows', { handle: handleOf('ravi') });
    const meenas = asked.body.data.following[0].id;
    await call('ravi', 'post', `/follows/${meenas}/accept`);
    await call('ravi', 'put', `/follows/${meenas}/records`, { personFundIds: [heldId] });
    expect((await overview('meena')).following[0].money).toEqual({ owedToYou: 0, owedByYou: 0 });
    expect((await overview('ravi')).followers.find((f) => f.id === followId).personFundIds).toEqual([lentId]);
    await call('meena', 'delete', `/follows/${meenas}`);
    expect((await overview('ravi')).followers).toHaveLength(1);
  });

  it('removing a follower forgets the marked records, so a new follow starts with nothing', async () => {
    await call('ravi', 'delete', `/follows/${followId}`);
    expect((await overview('asha')).following).toEqual([]);
    const again = await call('asha', 'post', '/follows', { handle: handleOf('ravi') });
    const id = again.body.data.following[0].id;
    await call('ravi', 'post', `/follows/${id}/accept`);
    expect((await overview('asha')).following[0].money).toBeNull();
    // The money records themselves stay
    expect((await call('ravi', 'get', `/person-funds/${lentId}`)).status).toBe(200);
  });

  it('deleting a profile ends its follows and frees the username', async () => {
    expect((await call('ravi', 'delete', '/profile')).body.data.profile).toBeNull();
    expect((await overview('asha')).following).toEqual([]);
    expect((await call('meena', 'put', '/profile', { name: 'Meena', handle: handleOf('ravi') })).status).toBe(200);
  });

  it('asks for a sign-in, and keeps its tables closed to the Supabase API', async () => {
    expect((await request(app).get('/api/v1/profile')).status).toBe(401);
    expect((await request(app).post('/api/v1/follows').send({ handle: 'x' })).status).toBe(401);
    const { rows } = await pool.query(
      `SELECT relname FROM pg_class WHERE relname IN ('profiles', 'follows', 'follow_records') AND relrowsecurity`
    );
    expect(rows).toHaveLength(3);
    expect(await db.query.profiles.findFirst({ where: eq(s.profiles.userId, people.ravi.id) })).toBeUndefined();
  });
});
