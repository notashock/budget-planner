import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { eq } from 'drizzle-orm';


// Planned payments can't be dated in the past: pin today so late-month runs keep their dates ahead.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-21T06:00:00Z'), shouldAdvanceTime: true });
afterAll(() => vi.useRealTimers());

describe('Entry location tags', () => {
  let app;
  let testUserId;
  let testUserEmail = `tx_location_${Date.now()}@example.com`;
  let authToken;
  let accountId;
  const year = 2026;
  const monthNum = 11;

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp({
      sessionSecret: 'test_loc_secret'
    });

    // Register user
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ email: testUserEmail, password: 'password123' });
    expect(regRes.status).toBe(201);
    testUserId = regRes.body.data.user.id;
    authToken = regRes.body.data.token;

    // Create primary bank account
    const bankRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Main Checking',
        institution: 'HDFC',
        accountType: 'checking',
        openingBalance: 100000,
        minimumBalance: 10000,
        isPrimary: true
      });
    expect(bankRes.status).toBe(201);
    accountId = bankRes.body.data.id;

    // Create month
    const monthRes = await request(app)
      .post('/api/months')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        year,
        month: monthNum,
        openingBalance: 100000,
        incomeAmount: 50000,
        safetyFloor: 10000,
        salaryAccountId: accountId
      });
    expect(monthRes.status).toBe(201);
  });

  afterAll(async () => {
    if (testUserId) {
      await db.delete(s.users).where(eq(s.users.id, testUserId));
    }
  });

  const auth = () => ({ Authorization: `Bearer ${authToken}` });

  it('stores a typed place with no coordinates', async () => {
    const res = await request(app).post(`/api/months/${year}/${monthNum}/transactions`).set(auth())
      .send({ name: 'Tea', amount: 2000, origin: 'spot', category: 'Food', date: `${year}-11-05`, accountId, location: '  Office   canteen ' });
    expect(res.status).toBe(201);
    expect(res.body.data.location).toBe('Office canteen');
    expect(res.body.data.locationLat).toBeNull();
    expect(res.body.data.locationLng).toBeNull();
  });

  it('stores a GPS place with rounded coordinates on the v1 route', async () => {
    const res = await request(app).post('/api/v1/transactions').set(auth())
      .send({ name: 'Groceries', amount: 45000, date: `${year}-11-06`, accountId, location: 'Big Bazaar, Whitefield', locationLat: 12.9698123, locationLng: 77.7499765 });
    expect(res.status).toBe(201);
    expect(res.body.data.location).toBe('Big Bazaar, Whitefield');
    expect(res.body.data.locationLat).toBe(12.96981);
    expect(res.body.data.locationLng).toBe(77.74998);
  });

  it('leaves the place alone on an edit that does not mention it, and clears it with an empty name', async () => {
    const created = await request(app).post('/api/v1/transactions').set(auth())
      .send({ name: 'Fuel', amount: 50000, date: `${year}-11-07`, accountId, location: 'HP pump', locationLat: 12.9, locationLng: 77.6 });
    const id = created.body.data.id;

    const renamed = await request(app).patch(`/api/v1/transactions/${id}`).set(auth()).send({ name: 'Petrol' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.location).toBe('HP pump');
    expect(renamed.body.data.locationLat).toBe(12.9);

    const cleared = await request(app).patch(`/api/v1/transactions/${id}`).set(auth()).send({ location: '' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.location).toBeNull();
    expect(cleared.body.data.locationLat).toBeNull();
    expect(cleared.body.data.locationLng).toBeNull();
  });

  it('entries without a place still save as before', async () => {
    const res = await request(app).post('/api/v1/transactions').set(auth())
      .send({ name: 'Bus', amount: 3000, date: `${year}-11-08`, accountId });
    expect(res.status).toBe(201);
    expect(res.body.data.location).toBeNull();
  });

  it('rejects bad places before writing anything', async () => {
    const tooLong = await request(app).post('/api/v1/transactions').set(auth())
      .send({ name: 'X', amount: 100, date: `${year}-11-08`, accountId, location: 'a'.repeat(81) });
    expect(tooLong.status).toBe(400);
    const badLat = await request(app).post('/api/v1/transactions').set(auth())
      .send({ name: 'X', amount: 100, date: `${year}-11-08`, accountId, location: 'Somewhere', locationLat: 95, locationLng: 10 });
    expect(badLat.status).toBe(400);
    const halfPair = await request(app).post('/api/v1/transactions').set(auth())
      .send({ name: 'X', amount: 100, date: `${year}-11-08`, accountId, location: 'Somewhere', locationLat: 12 });
    expect(halfPair.status).toBe(400);
  });

  it('reverse lookup needs sign-in and valid coordinates', async () => {
    expect((await request(app).get('/api/v1/places/reverse?lat=1&lng=2')).status).toBe(401);
    expect((await request(app).get('/api/v1/places/reverse?lat=abc&lng=2').set(auth())).status).toBe(400);
  });
});
