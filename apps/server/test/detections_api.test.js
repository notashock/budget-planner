import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized, inTransaction } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// Detected Transactions (ADR 0078): suggestions from bank SMS / email that only
// reach the ledger when the user confirms them, deduped for good by fingerprint.
describe('Detected Transactions API', () => {
  let app;
  let auth;
  let userId;
  let hdfcId;
  let sbiId;
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const today = `${year}-${String(month).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  let seq = 0;
  // A fresh message minute per call so detections without a reference stay distinct
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, seq++)).toISOString();

  const sms = (over = {}) => ({
    source: 'sms', direction: 'debit', amount: 45000, receivedAt: at(), txnDate: today,
    bankCode: 'HDFC', last4: '1234', instrument: 'account', counterparty: 'SWIGGY', ...over
  });
  const post = (body, headers = auth) => request(app).post('/api/v1/detections').set(headers).send(body);
  const balance = async (id) => (await db.query.accounts.findFirst({ where: eq(s.accounts.id, id) })).currentBalance;

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp();
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: `detections_${Date.now()}@example.com`, password: 'Password123!' });
    expect(reg.status).toBe(201);
    userId = reg.body.data.user.id;
    auth = { Authorization: `Bearer ${reg.body.data.token}` };

    const mk = async (name, institution, masked) => {
      const res = await request(app).post('/api/v1/accounts').set(auth)
        .send({ name, institution, type: 'bank', subtype: 'checking', accountNumberMasked: masked, openingBalance: 1000000, isPrimary: name === 'HDFC' });
      expect(res.status).toBe(201);
      return res.body.data.id;
    };
    hdfcId = await mk('HDFC', 'HDFC Bank', 'XXXX1234');
    sbiId = await mk('SBI', 'State Bank of India', 'XXXX9012');

    const m = await request(app).post('/api/months').set(auth)
      .send({ year, month, openingBalance: 2000000, incomeAmount: 0, safetyFloor: 0, salaryAccountId: hdfcId });
    expect([200, 201]).toContain(m.status);
  });

  afterAll(async () => {
    if (userId) await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it('stores a detection as pending, matched to the account by last 4, without moving money', async () => {
    const before = await balance(hdfcId);
    const res = await post({ detections: [sms({ reference: '634512987654', snippet: 'Sent Rs.450 Ref 634512987654' })] });
    expect(res.status).toBe(201);
    const d = res.body.data.detections[0];
    expect(d).toMatchObject({ status: 'pending', accountId: hdfcId, duplicate: false, amount: 45000 });
    expect(d.snippet).not.toContain('634512987654');
    expect(await balance(hdfcId)).toBe(before);
  });

  it('never stores the same transaction twice (receiver + inbox scan, retries, two phones)', async () => {
    const one = sms({ reference: '634500000001' });
    const first = await post({ detections: [one] });
    const again = await post({ detections: [{ ...one, receivedAt: at() }] });
    expect(again.body.data.detections[0]).toMatchObject({ id: first.body.data.detections[0].id, duplicate: true });

    // Without a reference, the same message time is the same message
    const noRef = sms({ counterparty: 'CHAI POINT', amount: 2000 });
    const a = await post(noRef);
    const b = await post(noRef);
    expect(b.body.data.detections[0]).toMatchObject({ id: a.body.data.detections[0].id, duplicate: true });
  });

  it('keeps two real same-amount spends at the same shop apart', async () => {
    const a = await post(sms({ counterparty: 'COFFEE', amount: 18000 }));
    const b = await post(sms({ counterparty: 'COFFEE', amount: 18000 }));
    expect(b.body.data.detections[0].id).not.toBe(a.body.data.detections[0].id);
    expect(b.body.data.detections[0].status).toBe('pending');
  });

  it('merges the email of a transaction already seen by SMS', async () => {
    const t = new Date(Date.UTC(2026, 1, 1, 10, 0)).toISOString();
    const viaSms = await post(sms({ amount: 99900, counterparty: 'AMAZON', receivedAt: t }));
    const viaMail = await post({ ...sms({ amount: 99900, counterparty: 'Amazon Pay India', receivedAt: new Date(Date.UTC(2026, 1, 1, 10, 4)).toISOString() }), source: 'gmail' });
    expect(viaMail.body.data.detections[0]).toMatchObject({ status: 'merged', mergedIntoId: viaSms.body.data.detections[0].id });

    const pending = await request(app).get('/api/v1/detections').set(auth);
    expect(pending.body.data.detections.some((d) => d.id === viaMail.body.data.detections[0].id)).toBe(false);
  });

  it('rejects bad input at the boundary', async () => {
    expect((await post(sms({ amount: -5 }))).status).toBe(400);
    expect((await post(sms({ amount: 10.5 }))).status).toBe(400);
    expect((await post(sms({ direction: 'sideways' }))).status).toBe(400);
    expect((await post(sms({ receivedAt: 'yesterday' }))).status).toBe(400);
    expect((await post({ detections: Array.from({ length: 51 }, () => sms()) })).status).toBe(400);
  });

  it('confirms a spend once: the ledger moves once, a repeat is a no-op', async () => {
    const d = (await post(sms({ amount: 30000, counterparty: 'ZOMATO' }))).body.data.detections[0];
    const before = await balance(hdfcId);
    const res = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({ as: 'spend', category: 'Food' });
    expect(res.status).toBe(200);
    expect(res.body.data.detection.status).toBe('confirmed');
    const txId = res.body.data.detection.transactionId;
    expect(txId).toBeTruthy();
    const tx = await db.query.transactions.findFirst({ where: eq(s.transactions.id, txId) });
    expect(tx).toMatchObject({ amount: 30000, category: 'Food', name: 'ZOMATO', isIncome: false, accountId: hdfcId, status: 'successful' });
    expect(await balance(hdfcId)).toBe(before - 30000);

    const repeat = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({ as: 'spend' });
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.alreadyConfirmed).toBe(true);
    expect(await balance(hdfcId)).toBe(before - 30000);
  });

  it('confirms a credit as income, and an ignored one cannot be confirmed', async () => {
    const credit = (await post(sms({ direction: 'credit', amount: 500000, counterparty: 'ACME PAYROLL' }))).body.data.detections[0];
    const before = await balance(hdfcId);
    const ok = await request(app).post(`/api/v1/detections/${credit.id}/confirm`).set(auth).send({});
    expect(ok.status).toBe(200);
    expect(await balance(hdfcId)).toBe(before + 500000);

    const junk = (await post(sms({ amount: 777 }))).body.data.detections[0];
    expect((await request(app).post(`/api/v1/detections/${junk.id}/ignore`).set(auth)).body.data.detection.status).toBe('ignored');
    const late = await request(app).post(`/api/v1/detections/${junk.id}/confirm`).set(auth).send({});
    expect(late.status).toBe(409);
  });

  it('logs an own-account transfer as one transfer, not a spend plus an income', async () => {
    const d = (await post(sms({ amount: 100000, counterparty: 'SELF' }))).body.data.detections[0];
    const [h, b] = [await balance(hdfcId), await balance(sbiId)];
    const res = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({ as: 'transfer', otherAccountId: sbiId });
    expect(res.status).toBe(200);
    expect(await balance(hdfcId)).toBe(h - 100000);
    expect(await balance(sbiId)).toBe(b + 100000);
  });

  it('keeps the detection on its own account when a credit is confirmed as a transfer', async () => {
    const d = (await post(sms({ direction: 'credit', amount: 70000, counterparty: 'SELF' }))).body.data.detections[0];
    expect(d.accountId).toBe(hdfcId);
    const [h, b] = [await balance(hdfcId), await balance(sbiId)];
    const res = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({ as: 'transfer', otherAccountId: sbiId });
    expect(res.status).toBe(200);
    expect(res.body.data.detection.accountId).toBe(hdfcId);
    expect(await balance(hdfcId)).toBe(h + 70000);
    expect(await balance(sbiId)).toBe(b - 70000);
  });

  it('reads "credited to A/c XX9012" as a transfer to your own account and folds in the credit leg', async () => {
    const debit = (await post(sms({ amount: 2500000, otherLast4: '9012', isTransfer: true, counterparty: '' }))).body.data.detections[0];
    expect(debit).toMatchObject({ status: 'pending', isTransfer: true, otherAccountId: sbiId, accountId: hdfcId });
    // The SBI alert for the same money arrives a minute later
    const credit = (await post(sms({ direction: 'credit', amount: 2500000, bankCode: 'SBI', last4: '9012', otherLast4: '1234', isTransfer: true, counterparty: '' }))).body.data.detections[0];
    expect(credit).toMatchObject({ status: 'merged', mergedIntoId: debit.id, accountId: sbiId });

    const [h, b] = [await balance(hdfcId), await balance(sbiId)];
    const res = await request(app).post(`/api/v1/detections/${debit.id}/confirm`).set(auth).send({ as: 'transfer' });
    expect(res.status).toBe(200);
    expect(await balance(hdfcId)).toBe(h - 2500000);
    expect(await balance(sbiId)).toBe(b + 2500000);
    const pending = (await request(app).get('/api/v1/detections').set(auth)).body.data.detections;
    expect(pending.some((x) => x.id === credit.id)).toBe(false);
  });

  it('pairs a debit and a credit of the same amount on two of your accounts, and unpairs them if it was not a transfer', async () => {
    const debit = (await post(sms({ amount: 888800, isTransfer: true, counterparty: '' }))).body.data.detections[0];
    expect(debit.otherAccountId).toBeNull();
    const credit = (await post(sms({ direction: 'credit', amount: 888800, bankCode: 'SBI', last4: '9012', counterparty: '' }))).body.data.detections[0];
    expect(credit.status).toBe('merged');
    const first = (await request(app).get('/api/v1/detections').set(auth)).body.data.detections.find((x) => x.id === debit.id);
    expect(first).toMatchObject({ isTransfer: true, otherAccountId: sbiId });

    // The user says it was a spend: the credit is its own entry again
    const res = await request(app).post(`/api/v1/detections/${debit.id}/confirm`).set(auth).send({ as: 'spend', category: 'Other', location: 'Home' });
    expect(res.status).toBe(200);
    const back = (await request(app).get('/api/v1/detections').set(auth)).body.data.detections.find((x) => x.id === credit.id);
    expect(back).toMatchObject({ status: 'pending', mergedIntoId: null });
    expect((await request(app).post(`/api/v1/detections/${credit.id}/ignore`).set(auth)).status).toBe(200);
  });

  it('does not pair the same amount on the same account', async () => {
    const a = (await post(sms({ amount: 123400, counterparty: 'SHOP' }))).body.data.detections[0];
    const b = (await post(sms({ direction: 'credit', amount: 123400, counterparty: 'FRIEND' }))).body.data.detections[0];
    expect(b.status).toBe('pending');
    for (const d of [a, b]) await request(app).post(`/api/v1/detections/${d.id}/ignore`).set(auth);
  });

  it('puts a place on the entry: the one picked, else where the phone was when the SMS came in', async () => {
    const picked = (await post(sms({ amount: 4100, counterparty: 'CAFE' }))).body.data.detections[0];
    const r1 = await request(app).post(`/api/v1/detections/${picked.id}/confirm`).set(auth)
      .send({ as: 'spend', category: 'Food', location: 'Blue Tokai, Indiranagar', locationLat: 12.97, locationLng: 77.64 });
    expect(r1.status).toBe(200);
    const t1 = await db.query.transactions.findFirst({ where: eq(s.transactions.id, r1.body.data.detection.transactionId) });
    expect(t1).toMatchObject({ location: 'Blue Tokai, Indiranagar', locationLat: 12.97, locationLng: 77.64 });

    // No place sent: the alert-time coordinates are used (named by coordinates when the geocoder is offline)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      askedInTransaction.push(inTransaction());
      throw new Error('offline');
    });
    const askedInTransaction = [];
    try {
      const gps = (await post(sms({ amount: 4200, counterparty: 'MART', locationLat: 12.912345, locationLng: 77.645678 }))).body.data.detections[0];
      expect(gps).toMatchObject({ locationLat: 12.91235, locationLng: 77.64568 });
      const r2 = await request(app).post(`/api/v1/detections/${gps.id}/confirm`).set(auth).send({ as: 'spend', category: 'Shopping' });
      expect(r2.status).toBe(200);
      const t2 = await db.query.transactions.findFirst({ where: eq(s.transactions.id, r2.body.data.detection.transactionId) });
      expect(t2).toMatchObject({ location: '12.91235, 77.64568', locationLat: 12.91235, locationLng: 77.64568 });
      // No database transaction is held open while the map service answers
      expect(askedInTransaction).toEqual([false]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('edits the whole entry on confirm: name, amount, date, account, note', async () => {
    const d = (await post(sms({ amount: 99900, counterparty: 'AMZN MKTP' }))).body.data.detections[0];
    const res = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({
      as: 'spend', name: 'Headphones', amount: 89900, date: today, accountId: sbiId, category: 'Shopping', note: 'Gift', location: 'Online'
    });
    expect(res.status).toBe(200);
    const tx = await db.query.transactions.findFirst({ where: eq(s.transactions.id, res.body.data.detection.transactionId) });
    expect(tx).toMatchObject({ name: 'Headphones', amount: 89900, accountId: sbiId, category: 'Shopping', note: 'Gift', location: 'Online' });
  });

  it('stores nothing from a batch that has one bad item', async () => {
    const good = sms({ amount: 31337 });
    expect((await post({ detections: [good, sms({ amount: -1 })] })).status).toBe(400);
    const rows = await db.query.detections.findMany({ where: eq(s.detections.userId, userId) });
    expect(rows.some((r) => r.amount === 31337)).toBe(false);
  });

  it('leaves the detection pending when the ledger refuses the entry', async () => {
    const d = (await post(sms({ amount: 1500 }))).body.data.detections[0];
    const bad = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth)
      .send({ as: 'transfer', otherAccountId: hdfcId });
    expect(bad.status).toBe(400);
    const row = await db.query.detections.findFirst({ where: eq(s.detections.id, d.id) });
    expect(row.status).toBe('pending');
    expect((await request(app).post(`/api/v1/detections/${d.id}/ignore`).set(auth)).status).toBe(200);
  });

  it('asks for the rupee amount of a foreign-currency spend', async () => {
    const d = (await post(sms({ amount: 2000, currency: 'USD', counterparty: 'NETFLIX.COM' }))).body.data.detections[0];
    const missing = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({ as: 'spend' });
    expect(missing.status).toBe(400);
    expect((await request(app).get('/api/v1/detections').set(auth)).body.data.detections.find((x) => x.id === d.id).status).toBe('pending');
    const ok = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({ as: 'spend', amount: 172000 });
    expect(ok.status).toBe(200);
  });

  it('links a detection to an entry the user already typed in', async () => {
    const manual = await request(app).post('/api/v1/transactions').set(auth)
      .send({ name: 'Lunch', amount: 25000, date: today, accountId: hdfcId, category: 'Food' });
    expect(manual.status).toBe(201);
    const d = (await post(sms({ amount: 25000, counterparty: 'CAFE' }))).body.data.detections[0];
    const before = await balance(hdfcId);
    const res = await request(app).post(`/api/v1/detections/${d.id}/link`).set(auth).send({ transactionId: manual.body.data.id });
    expect(res.status).toBe(200);
    expect(res.body.data.detection).toMatchObject({ status: 'confirmed', transactionId: manual.body.data.id });
    expect(await balance(hdfcId)).toBe(before);
  });

  it('keeps detections private to their owner', async () => {
    const d = (await post(sms({ amount: 4321 }))).body.data.detections[0];
    const other = await request(app).post('/api/auth/register').send({ email: `det_other_${Date.now()}@example.com`, password: 'Password123!' });
    const otherAuth = { Authorization: `Bearer ${other.body.data.token}` };
    expect((await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(otherAuth).send({})).status).toBe(404);
    expect((await request(app).get('/api/v1/detections').set(otherAuth)).body.data.detections).toHaveLength(0);
    await db.delete(s.users).where(eq(s.users.id, other.body.data.user.id));
  });

  it('learns the account and category from the last answer for that bank and card', async () => {
    // Digits the user never saved: no account to match until they pick one
    const first = (await post(sms({ bankCode: 'KOTAK', last4: '7777', counterparty: 'DMART', amount: 31000, reference: '634577770001' }))).body.data.detections[0];
    expect(first.accountId).toBeNull();
    const ok = await request(app).post(`/api/v1/detections/${first.id}/confirm`).set(auth)
      .send({ as: 'spend', category: 'Groceries', accountId: sbiId, locationLat: 12.97, locationLng: 77.59 });
    expect(ok.status).toBe(200);

    const next = (await post(sms({ bankCode: 'KOTAK', last4: '7777', counterparty: 'DMart', amount: 12000, reference: '634577770002' }))).body.data.detections[0];
    expect(next.accountId).toBe(sbiId);
    const list = await request(app).get('/api/v1/detections').set(auth);
    const row = list.body.data.detections.find((x) => x.id === next.id);
    expect(row.suggestedCategory).toBe('Groceries');
  });

  it('never lets the model put a credit card alert on a bank account', async () => {
    for (let i = 0; i < 4; i++) {
      const d = (await post(sms({ counterparty: 'BLINKIT', amount: 20000 + i, reference: `63455550000${i}` }))).body.data.detections[0];
      await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(auth).send({ as: 'spend', category: 'Groceries', accountId: hdfcId });
    }
    const guessFor = async (snippet, last4) => (await post(sms({ counterparty: 'BLINKIT', amount: 20009, instrument: 'card', last4, snippet, reference: `63455551${last4}` }))).body.data.detections[0];
    // The bank and payee point at the HDFC account, and "Card" alone could be its debit card
    expect((await guessFor('Rs.200 spent on HDFC Bank Card 4471', '4471')).suggestedAccountId).toBe(hdfcId);
    expect((await guessFor('Rs.200 spent on HDFC Bank Credit Card 4472', '4472')).suggestedAccountId).toBeUndefined();
  });

  it('preselects how a payee was logged before, and follows a changed answer', async () => {
    const pending = async (id) => (await request(app).get('/api/v1/detections').set(auth)).body.data.detections.find((x) => x.id === id);
    // Rent to a landlord, logged as a transfer to the savings account
    const rent = (await post(sms({ bankCode: 'YES', last4: '5151', counterparty: 'LANDLORD R', amount: 1500000, reference: '634551510001' }))).body.data.detections[0];
    expect((await pending(rent.id)).suggestedKind).not.toBe('transfer');
    await request(app).post(`/api/v1/detections/${rent.id}/confirm`).set(auth).send({ as: 'transfer', accountId: hdfcId, otherAccountId: sbiId });

    const again = (await post(sms({ bankCode: 'YES', last4: '5151', counterparty: 'LANDLORD R', amount: 1500000, reference: '634551510002' }))).body.data.detections[0];
    expect(again.accountId).toBe(hdfcId);
    expect(await pending(again.id)).toMatchObject({ suggestedKind: 'transfer', suggestedOtherAccountId: sbiId });

    // Changed to a spend: the next one is preselected as a spend
    await request(app).post(`/api/v1/detections/${again.id}/confirm`).set(auth).send({ as: 'spend', category: 'Utilities', accountId: hdfcId });
    const third = (await post(sms({ bankCode: 'YES', last4: '5151', counterparty: 'LANDLORD R', amount: 1500000, reference: '634551510003' }))).body.data.detections[0];
    const row = await pending(third.id);
    expect(row.suggestedKind).toBe('spend');
    expect(row.suggestedOtherAccountId).toBeUndefined();
  });

  it('tells a payee\'s payments apart by amount, and takes the note from what the user called them', async () => {
    const log = async (over, body) => {
      const { id } = (await post({ detections: [sms(over)] })).body.data.detections[0];
      const res = await request(app).post(`/api/v1/detections/${id}/confirm`).set(auth).send({ as: 'spend', accountId: hdfcId, ...body });
      expect(res.status).toBe(200);
    };
    const kumar = { counterparty: 'kumar.r@okaxis' };
    for (let i = 0; i < 3; i += 1) await log({ ...kumar, amount: 2000 + i * 500 }, { category: 'Food', name: 'Tea' });
    await log({ ...kumar, amount: 800000 }, { category: 'Utilities', name: 'Room rent' });

    const [tea, rent, fresh] = (await post({ detections: [
      sms({ ...kumar, amount: 2200 }), sms({ ...kumar, amount: 820000 }), sms({ counterparty: 'PYU*BLUE TOKAI PVT LTD', amount: 31000 })
    ] })).body.data.detections;
    expect(tea).toMatchObject({ suggestedCategory: 'Food', suggestedNote: 'Tea' });
    expect(rent).toMatchObject({ suggestedCategory: 'Utilities', suggestedNote: 'Room rent' });
    expect(fresh).toMatchObject({ suggestedNote: 'Blue Tokai' });
  });

  it('remembers a payment whose bank names nobody by its account and amount', async () => {
    const first = (await post({ detections: [sms({ counterparty: '', amount: 64900 })] })).body.data.detections[0];
    await request(app).post(`/api/v1/detections/${first.id}/confirm`).set(auth).send({ as: 'spend', accountId: hdfcId, category: 'Entertainment', name: 'Streaming' });
    const next = (await post({ detections: [sms({ counterparty: '', amount: 64900 })] })).body.data.detections[0];
    expect(next).toMatchObject({ suggestedCategory: 'Entertainment', suggestedNote: 'Streaming' });
  });

  it('pairs a self transfer between banks by its UPI reference, even with no saved digits', async () => {
    const out = (await post(sms({ bankCode: 'KOTAK', last4: '3333', direction: 'debit', amount: 777700, counterparty: 'ASHOK', reference: '436577770001' }))).body.data.detections[0];
    const into = (await post(sms({ bankCode: 'IDFC', last4: '4444', direction: 'credit', amount: 777700, counterparty: '', reference: '436577770001' }))).body.data.detections[0];
    expect(into).toMatchObject({ status: 'merged', mergedIntoId: out.id, isTransfer: true });
    const list = await request(app).get('/api/v1/detections').set(auth);
    expect(list.body.data.detections.find((x) => x.id === out.id)).toMatchObject({ isTransfer: true });
    expect(list.body.data.detections.find((x) => x.id === into.id)).toBeUndefined();
  });

  it('pairs a UPI transfer between two saved accounts with no transfer wording', async () => {
    const out = (await post(sms({ direction: 'debit', amount: 888800, counterparty: 'ASHOK', reference: '436588880001' }))).body.data.detections[0];
    const into = (await post(sms({ bankCode: 'SBI', last4: '9012', direction: 'credit', amount: 888800, counterparty: 'ashok@okhdfc', reference: '436588880001' }))).body.data.detections[0];
    expect(into).toMatchObject({ status: 'merged', mergedIntoId: out.id, accountId: sbiId, otherAccountId: hdfcId });
    const list = await request(app).get('/api/v1/detections').set(auth);
    expect(list.body.data.detections.find((x) => x.id === out.id)).toMatchObject({ isTransfer: true, otherAccountId: sbiId });
  });

  it('pairs the debit and credit by amount and account numbers, even hours apart', async () => {
    const t = Date.UTC(2026, 0, 2, 10, 0);
    const out = (await post(sms({ bankCode: 'AXIS', last4: '5555', otherLast4: '6666', direction: 'debit', amount: 999900, counterparty: '', reference: null, receivedAt: new Date(t).toISOString() }))).body.data.detections[0];
    const into = (await post(sms({ bankCode: 'IDFC', last4: '6666', direction: 'credit', amount: 999900, counterparty: '', reference: null, receivedAt: new Date(t + 2 * 3600_000).toISOString() }))).body.data.detections[0];
    expect(into).toMatchObject({ status: 'merged', mergedIntoId: out.id, isTransfer: true });
  });

  it('never pairs two people paying the same amount at the same time', async () => {
    // Different UPI references: a spend at Swiggy and a friend paying you back
    const spend = (await post(sms({ amount: 64000, counterparty: 'SWIGGY', reference: '436564000001' }))).body.data.detections[0];
    const friend = (await post(sms({ bankCode: 'SBI', last4: '9012', direction: 'credit', amount: 64000, counterparty: 'friend@okaxis', reference: '436564000002' }))).body.data.detections[0];
    expect(friend).toMatchObject({ status: 'pending', isTransfer: false, otherAccountId: null });
    expect(spend.isTransfer).toBe(false);

    // A card purchase and a credit with no references: timing alone is not enough
    const card = (await post(sms({ amount: 92000, instrument: 'card', counterparty: 'myntra@apl', reference: null }))).body.data.detections[0];
    const back = (await post(sms({ bankCode: 'SBI', last4: '9012', direction: 'credit', amount: 92000, counterparty: '', reference: null }))).body.data.detections[0];
    expect(back).toMatchObject({ status: 'pending', isTransfer: false });
    expect(card.isTransfer).toBe(false);
  });

  it('a pair logged as a spend gives the other leg back as a plain credit', async () => {
    const out = (await post(sms({ amount: 55500, counterparty: 'SWIGGY', reference: '436555500001' }))).body.data.detections[0];
    const into = (await post(sms({ bankCode: 'SBI', last4: '9012', direction: 'credit', amount: 55500, counterparty: '', reference: '436555500001' }))).body.data.detections[0];
    expect(into.status).toBe('merged');
    const ok = await request(app).post(`/api/v1/detections/${out.id}/confirm`).set(auth).send({ as: 'spend', category: 'Food', locationLat: 12.97, locationLng: 77.59 });
    expect(ok.status).toBe(200);
    const list = await request(app).get('/api/v1/detections').set(auth);
    expect(list.body.data.detections.find((x) => x.id === into.id)).toMatchObject({ status: 'pending', isTransfer: false, otherAccountId: null });
  });

  describe('capture tokens', () => {
    let token;
    let tokenId;
    const cap = () => ({ Authorization: `Bearer ${token}` });

    beforeAll(async () => {
      const res = await request(app).post('/api/v1/capture/tokens').set(auth).send({ deviceName: 'Pixel test' });
      expect(res.status).toBe(201);
      ({ token, id: tokenId } = res.body.data);
    });

    it('can post, list and answer detections, read templates and save banks', async () => {
      const d = (await post(sms({ amount: 1111 }), cap())).body.data.detections[0];
      expect(d.status).toBe('pending');
      expect((await request(app).get('/api/v1/detections').set(cap())).status).toBe(200);
      expect((await request(app).post(`/api/v1/detections/${d.id}/ignore`).set(cap())).status).toBe(200);
      const t = await request(app).get('/api/v1/capture/templates').set(cap());
      expect(t.body.data.banks.find((b) => b.code === 'HDFC').smsSenders).toContain('HDFCBK');
      const banks = await request(app).put('/api/v1/capture/banks').set(cap())
        .send({ banks: [{ bankCode: 'hdfc', senderHeaders: ['HDFCBK', 'bad header!'] }, { bankCode: 'PAYTMPB', status: 'ignored' }] });
      expect(banks.status).toBe(200);
      expect(banks.body.data.banks.find((b) => b.bankCode === 'HDFC').senderHeaders).toEqual(['HDFCBK']);
    });

    it('cannot touch the rest of the budget or make more tokens', async () => {
      expect((await request(app).get('/api/v1/accounts').set(cap())).status).toBe(401);
      expect((await request(app).post('/api/v1/transactions').set(cap()).send({ amount: 1, name: 'x' })).status).toBe(401);
      expect((await request(app).post('/api/v1/capture/tokens').set(cap()).send({})).status).toBe(401);
    });

    it('stops working the moment it is revoked', async () => {
      expect((await request(app).get('/api/v1/capture/tokens').set(auth)).body.data.tokens.some((t) => t.id === tokenId)).toBe(true);
      expect((await request(app).delete(`/api/v1/capture/tokens/${tokenId}`).set(auth)).status).toBe(200);
      expect((await request(app).get('/api/v1/detections').set(cap())).status).toBe(401);
    });
  });
});
