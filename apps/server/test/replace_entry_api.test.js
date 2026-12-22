import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDatabaseInitialized } from '../src/db/index.js';

vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-21T06:00:00Z'), shouldAdvanceTime: true });
afterAll(() => vi.useRealTimers());

describe('Change type: the new entry and the delete are one step', () => {
  let app, token, bank, wallet;
  const send = (method, path, body) => request(app)[method](path).set('Authorization', `Bearer ${token}`).send(body);
  const MONTH = '/api/v1/periods/2026/11/transactions';
  const entry = (body) => ({ name: 'Tea', amount: 2000, date: '2026-11-20', status: 'successful', origin: 'spot', category: 'Food', accountId: bank, ...body });
  const all = async () => (await send('get', '/api/v1/transactions')).body.data;
  const balance = async (type) => (await send('get', `/api/v1/accounts?type=${type}`)).body.data[0].currentBalance;

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp({ sessionSecret: 'replace_secret' });
    token = (await request(app).post('/api/auth/register').send({ email: `replace_${Date.now()}@example.com`, password: 'password123' })).body.data.token;
    bank = (await send('post', '/api/v1/accounts', { name: 'Main', type: 'bank', openingBalance: 100000, isPrimary: true })).body.data.id;
    wallet = (await send('post', '/api/v1/accounts', { name: 'Paytm', type: 'wallet', openingBalance: 50000 })).body.data.id;
    await send('post', '/api/months', { year: 2026, month: 11, openingBalance: 100000, incomeAmount: 0 });
  });

  it('spend to income, then to a move, then back to a spend', async () => {
    const spend = (await send('post', MONTH, entry())).body.data;
    const income = await send('post', MONTH, entry({ isIncome: true, replaces: { transactionId: spend.id } }));
    expect(income.status).toBe(201);
    expect((await all()).map((t) => t.id)).toEqual([income.body.data.id]);
    expect(await balance('bank')).toBe(102000);

    const move = await send('post', '/api/v1/transfers', {
      sourceAccountId: bank, destinationAccountId: wallet, amount: 2000, date: '2026-11-20', replaces: { transactionId: income.body.data.id }
    });
    expect(move.status).toBe(201);
    expect([await balance('bank'), await balance('wallet')]).toEqual([98000, 52000]);

    const back = await send('post', '/api/v1/transactions', entry({ replaces: { transferId: move.body.data.id } }));
    expect(back.status).toBe(201);
    expect((await all()).map((t) => t.id)).toEqual([back.body.data.id]);
    expect([await balance('bank'), await balance('wallet')]).toEqual([98000, 50000]);
  });

  it('saves nothing when the original can not be deleted', async () => {
    const before = await all();
    for (const transactionId of ['not-an-id', '00000000-0000-4000-8000-000000000000']) {
      expect((await send('post', MONTH, entry({ isIncome: true, replaces: { transactionId } }))).status).toBe(404);
    }
    expect(await all()).toEqual(before);
  });

  it('keeps the original when the new entry is refused', async () => {
    const [original] = await all();
    const res = await send('post', '/api/v1/transfers', {
      sourceAccountId: bank, destinationAccountId: bank, amount: 2000, date: '2026-11-20', replaces: { transactionId: original.id }
    });
    expect(res.status).toBe(400);
    expect((await all()).map((t) => t.id)).toEqual([original.id]);
  });
});
