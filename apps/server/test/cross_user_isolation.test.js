import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, pool, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { addDays } from '../src/domain/cardService.js';

// Every user-owned area stays inside its owner's scope: user B never sees,
// changes or points at anything of user A's, through any list, lookup by id,
// update, delete or reference. Started from a phone report of cards showing
// outside the signed-in user's scope.
describe('Cross-user isolation', () => {
  let app;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const start = addDays(today, -45);
  const statementDay = Number(addDays(today, -5).split('-')[2]);
  const dueDay = Math.min(28, Number(addDays(today, 3).split('-')[2]));

  const users = {};
  const a = {}; // ids of everything user A owns

  const register = async (tag) => {
    const res = await request(app).post('/api/auth/register')
      .send({ email: `iso_${tag}_${Date.now()}@example.com`, password: 'Password123!' });
    expect(res.status).toBe(201);
    return { id: res.body.data.user.id, auth: { Authorization: `Bearer ${res.body.data.token}` } };
  };
  const as = (who) => ({
    get: (url) => request(app).get(url).set(users[who].auth),
    post: (url, body = {}) => request(app).post(url).set(users[who].auth).send(body),
    put: (url, body = {}) => request(app).put(url).set(users[who].auth).send(body),
    patch: (url, body = {}) => request(app).patch(url).set(users[who].auth).send(body),
    del: (url) => request(app).delete(url).set(users[who].auth)
  });
  const balanceOf = async (id) => (await db.query.accounts.findFirst({ where: eq(s.accounts.id, id) })).currentBalance;
  const mentionsA = (body) => {
    const text = JSON.stringify(body);
    return Object.values(a).filter((id) => id && text.includes(id));
  };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp();
    users.a = await register('a');
    users.b = await register('b');
    const A = as('a');
    const B = as('b');

    let res = await A.post('/api/v1/accounts', { name: 'A bank', type: 'bank', openingBalance: 5000000, isPrimary: true });
    expect(res.status).toBe(201);
    a.bank = res.body.data.id;
    res = await A.post('/api/v1/accounts', { name: 'A wallet', type: 'wallet', openingBalance: 100000 });
    expect(res.status).toBe(201);
    a.wallet = res.body.data.id;
    res = await A.post('/api/v1/accounts', {
      name: 'A card', type: 'credit_card', creditLimit: 5000000, statementDay, dueDay,
      payFromAccountId: a.bank, currentOutstanding: 0, openingBalanceDate: start
    });
    expect(res.status).toBe(201);
    a.card = res.body.data.id;
    res = await A.post('/api/months', { year, month, openingBalance: 5000000, incomeAmount: 0, safetyFloor: 0, salaryAccountId: a.bank });
    expect([200, 201]).toContain(res.status);
    res = await A.post('/api/v1/transactions', { name: 'A swipe', amount: 200000, origin: 'spot', date: addDays(start, 2), accountId: a.card, category: 'Food' });
    expect(res.status).toBe(201);
    a.tx = res.body.data.id;
    res = await A.post(`/api/v1/periods/${year}/${month}/goals`, { name: 'A goal', targetAmount: 100000, priority: 1, fundingAccountId: a.bank });
    expect([200, 201]).toContain(res.status);
    a.goal = (res.body.data.goal || res.body.data).id;
    res = await A.post('/api/v1/person-funds', { personName: 'A friend', direction: 'lent', amount: 50000, date: today, accountId: a.bank });
    expect(res.status).toBe(201);
    a.fund = res.body.data.id;
    res = await A.post('/api/v1/transfers', { sourceAccountId: a.bank, destinationAccountId: a.wallet, amount: 10000, date: today, note: 'A top-up' });
    expect(res.status).toBe(201);
    a.transfer = (res.body.data.transfer || res.body.data).id;
    res = await A.get(`/api/v1/cards/${a.card}`);
    expect(res.status).toBe(200);
    a.statement = res.body.data.statements[0]?.id;

    // B has an account and a month of its own
    res = await B.post('/api/v1/accounts', { name: 'B bank', type: 'bank', openingBalance: 100000, isPrimary: true });
    expect(res.status).toBe(201);
    users.b.bank = res.body.data.id;
    res = await B.post('/api/months', { year, month, openingBalance: 100000, incomeAmount: 0, safetyFloor: 0, salaryAccountId: users.b.bank });
    expect([200, 201]).toContain(res.status);
  });

  afterAll(async () => {
    const ids = [users.a?.id, users.b?.id].filter(Boolean);
    if (ids.length) await db.delete(s.users).where(inArray(s.users.id, ids));
  });

  it('lists show none of the other user\'s data', async () => {
    const B = as('b');
    const lists = [
      '/api/v1/accounts', '/api/v1/cards', '/api/v1/person-funds', '/api/v1/transactions', '/api/v1/transfers',
      '/api/v1/periods', `/api/v1/periods/${year}/${month}`, `/api/v1/periods/${year}/${month}/transactions`,
      `/api/v1/periods/${year}/${month}/goals`, '/api/v1/reports/irregular', '/api/bank-accounts', '/api/bank-accounts/all',
      '/api/wallets', '/api/transfers', '/api/transactions', '/api/salary-templates', '/api/settings', '/api/auth/me',
      `/api/months/${year}/${month}`, `/api/v1/periods/${year}/${month}/month-end-review`
    ];
    for (const url of lists) {
      const res = await B.get(url);
      expect(res.status, url).toBeLessThan(500);
      expect(mentionsA(res.body), url).toEqual([]);
    }
  });

  it('lookups by id return not found', async () => {
    const B = as('b');
    for (const url of [`/api/v1/cards/${a.card}`, `/api/v1/person-funds/${a.fund}`]) {
      const res = await B.get(url);
      expect(res.status, url).toBe(404);
    }
  });

  it('updates and deletes of the other user\'s rows change nothing', async () => {
    const B = as('b');
    const attempts = [
      () => B.patch(`/api/v1/accounts/${a.bank}`, { name: 'taken' }),
      () => B.put(`/api/bank-accounts/${a.bank}`, { name: 'taken' }),
      () => B.put(`/api/wallets/${a.wallet}`, { name: 'taken' }),
      () => B.patch(`/api/v1/transactions/${a.tx}`, { name: 'taken' }),
      () => B.post(`/api/v1/transactions/${a.tx}/cancel`),
      () => B.patch(`/api/v1/goals/${a.goal}`, { name: 'taken' }),
      () => B.post(`/api/v1/goals/${a.goal}/defer`),
      () => B.patch(`/api/v1/person-funds/${a.fund}`, { personName: 'taken' }),
      () => B.post(`/api/v1/person-funds/${a.fund}/entries`, { flow: 'in', amount: 1000, date: today }),
      () => B.patch(`/api/v1/transfers/${a.transfer}`, { note: 'taken' }),
      () => B.post(`/api/v1/cards/statements/${a.statement}/confirm`, {}),
      () => B.post(`/api/v1/cards/statements/${a.statement}/pay`, { amount: 1000, fromAccountId: users.b.bank }),
      () => B.del(`/api/v1/transactions/${a.tx}`),
      () => B.del(`/api/v1/goals/${a.goal}`),
      () => B.del(`/api/v1/person-funds/${a.fund}`),
      () => B.del(`/api/v1/transfers/${a.transfer}`),
      () => B.del(`/api/v1/accounts/${a.card}`),
      () => B.del(`/api/v1/accounts/${a.bank}`)
    ];
    for (const attempt of attempts) {
      const res = await attempt();
      const what = `${res.req.method} ${res.req.path}`;
      // Deleting a transaction is idempotent for the phone's retries: an id the
      // user does not own reads as "already removed" and deletes nothing (checked below).
      if (res.status === 200 && res.req.method === 'DELETE' && res.req.path.includes('/transactions/')) {
        expect(res.body.data.message, what).toBe('Transaction already removed');
        continue;
      }
      expect([400, 403, 404], what).toContain(res.status);
    }

    const A = as('a');
    expect((await A.get(`/api/v1/cards/${a.card}`)).body.data.name).toBe('A card');
    expect((await A.get(`/api/v1/person-funds/${a.fund}`)).body.data.personName).toBe('A friend');
    const accounts = (await A.get('/api/v1/accounts')).body.data;
    expect(accounts.find((x) => x.id === a.bank)?.name).toBe('A bank');
    const goal = await db.query.goals.findFirst({ where: eq(s.goals.id, a.goal) });
    expect(goal.name).toBe('A goal');
    const tx = await db.query.transactions.findFirst({ where: eq(s.transactions.id, a.tx) });
    expect(tx.name).toBe('A swipe');
    expect(tx.status).toBe('successful');
  });

  it('nothing new can point at the other user\'s accounts', async () => {
    const B = as('b');
    const bankBefore = await balanceOf(a.bank);
    const cardBefore = await balanceOf(a.card);

    let res = await B.post(`/api/v1/periods/${year}/${month}/goals`, { name: 'B goal', targetAmount: 1000, fundingAccountId: a.bank });
    expect(res.status).toBe(400);
    res = await B.put('/api/settings', { defaultSalaryAccountId: a.bank });
    expect(res.status).toBe(400);
    res = await B.post('/api/v1/transactions', { name: 'B spend', amount: 1000, origin: 'spot', date: today, accountId: a.card, category: 'Food' });
    if (res.status === 201) expect(res.body.data.accountId).not.toBe(a.card);
    res = await B.post('/api/v1/transfers', { sourceAccountId: users.b.bank, destinationAccountId: a.bank, amount: 1000, date: today });
    expect(res.status).toBeGreaterThanOrEqual(400);
    res = await B.post('/api/v1/person-funds', { personName: 'B friend', direction: 'lent', amount: 1000, date: today, accountId: a.bank });
    if (res.status === 201) expect(mentionsA(res.body)).toEqual([]);

    expect(await balanceOf(a.bank)).toBe(bankBefore);
    expect(await balanceOf(a.card)).toBe(cardBefore);
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM transactions WHERE user_id = $1 AND (account_id = ANY($2) OR destination_account_id = ANY($2))`,
      [users.b.id, [a.bank, a.wallet, a.card]]
    );
    expect(rows[0].n).toBe(0);
  });

  it('a card counts only its owner\'s rows, even if another user\'s row names it', async () => {
    const A = as('a');
    const before = (await A.get(`/api/v1/cards/${a.card}`)).body.data.outstanding;
    // A row written before the ownership checks existed, naming A's card
    const { rows } = await pool.query(
      `INSERT INTO transactions (user_id, name, amount, date, status, origin, account_id, is_income, category)
       VALUES ($1, 'stray', 99900, $2, 'successful', 'spot', $3, false, 'Food') RETURNING id`,
      [users.b.id, today, a.card]
    );
    try {
      const after = (await A.get(`/api/v1/cards/${a.card}`)).body.data;
      expect(after.outstanding).toBe(before);
      expect(JSON.stringify(after)).not.toContain(rows[0].id);
    } finally {
      await pool.query('DELETE FROM transactions WHERE id = $1', [rows[0].id]);
    }
  });
});
