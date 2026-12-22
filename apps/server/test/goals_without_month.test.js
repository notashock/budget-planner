import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized, pool, readSchemaState, syncGoalWithoutMonthSchema } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// Variable income: a user without months can still save goals (ADR 0082).
describe('Goals without a month', () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const today = `${year}-${String(month).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  let app;
  let auth;
  let userId;
  let bankId;
  const send = (method, path, body) => request(app)[method](`/api/v1${path}`).set(auth).send(body);
  const goals = async () => (await send('get', '/goals')).body.data;
  const byName = async (name) => (await goals()).find((g) => g.name === name);

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp();
    const reg = await request(app).post('/api/auth/register')
      .send({ email: `goals_nomonth_${Date.now()}@example.com`, password: 'Password123!' });
    userId = reg.body.data.user.id;
    auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const bank = await send('post', '/accounts', { name: 'Main', type: 'bank', subtype: 'checking', openingBalance: 1000000, isPrimary: true });
    bankId = bank.body.data.id;
    await db.insert(s.settings).values({ userId, defaultSafetyFloor: 100000 })
      .onConflictDoUpdate({ target: s.settings.userId, set: { defaultSafetyFloor: 100000 } });
  });

  afterAll(async () => {
    if (userId) await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it('the start-up repair drops the old NOT NULL, and can run again', async () => {
    expect((await readSchemaState()).goal_month_required).toBe(false);
    await syncGoalWithoutMonthSchema();
    const { rows } = await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'goals' AND column_name = 'month_id'");
    expect(rows[0].is_nullable).toBe('YES');
  });

  it('saves a goal and says what fits now, in priority order', async () => {
    const phone = await send('post', '/goals', { name: 'Phone', targetAmount: 600000, priority: 0 });
    expect(phone.status).toBe(201);
    expect(phone.body.data).toMatchObject({ monthId: null, fundingAccountId: bankId });
    // 10,000 less the 1,000 minimum leaves 9,000; the phone keeps 6,000 of it
    expect(phone.body.data.recommendation).toMatchObject({ feasible: true, recommendedDate: today, savingsBuffer: 300000 });
    const desk = await send('post', '/goals', { name: 'Desk', targetAmount: 500000, priority: 1 });
    expect(desk.body.data.recommendation).toMatchObject({ feasible: false, projectedFloorDeficit: 200000 });
  });

  it('unpaid plans are taken off what can be spent', async () => {
    const plan = await send('post', '/transactions', {
      name: 'Rent', amount: 100000, plannedAmount: 100000, status: 'planned', origin: 'planned', date: today, plannedDate: today, accountId: bankId
    });
    expect(plan.status).toBe(201);
    expect((await byName('Phone')).recommendation.savingsBuffer).toBe(200000);
  });

  it('money held for someone is not yours to spend', async () => {
    await db.insert(s.transactions).values({
      userId, name: 'Kept', status: 'successful', origin: 'held_in', amount: 50000, date: today, accountId: bankId, isIncome: true
    });
    const main = await db.query.accounts.findFirst({ where: eq(s.accounts.id, bankId) });
    expect((await byName('Phone')).recommendation.savingsBuffer).toBe(main.currentBalance - 50000 - 100000 - 100000 - 600000);
  });

  it('schedules the payment without a month, and has no next month to defer to', async () => {
    const phone = await byName('Phone');
    const done = await send('post', `/goals/${phone.id}/schedule`, {});
    expect(done.status).toBe(201);
    expect(done.body.data.transaction).toMatchObject({ monthId: null, status: 'planned', date: today, amount: 600000 });
    const desk = await byName('Desk');
    expect((await send('post', `/goals/${desk.id}/defer`)).status).toBe(400);
    expect(desk.recommendation.projectedFloorDeficit).toBeGreaterThan(0); // the scheduled phone still counts
  });

  it('another user sees none of them', async () => {
    const reg = await request(app).post('/api/auth/register')
      .send({ email: `goals_other_${Date.now()}@example.com`, password: 'Password123!' });
    const other = await request(app).get('/api/v1/goals').set({ Authorization: `Bearer ${reg.body.data.token}` });
    expect(other.body.data).toEqual([]);
    await db.delete(s.users).where(eq(s.users.id, reg.body.data.user.id));
  });

  it('the first month takes the goals and their planned payment', async () => {
    const created = await request(app).post('/api/months').set(auth)
      .send({ year, month, openingBalance: 1000000, incomeAmount: 0, safetyFloor: 0, salaryAccountId: bankId });
    expect(created.status).toBe(201);
    expect(await goals()).toEqual([]);
    const inMonth = await send('get', `/periods/${year}/${month}/goals`);
    expect(inMonth.body.data.map((g) => g.name).sort()).toEqual(['Desk', 'Phone']);
    const monthId = inMonth.body.data[0].monthId;
    const payment = await db.query.transactions.findFirst({ where: eq(s.transactions.goalId, inMonth.body.data.find((g) => g.name === 'Phone').id) });
    expect(payment.monthId).toBe(monthId);
    expect((await send('post', '/goals', { name: 'Late', targetAmount: 100 })).status).toBe(400);
  });
});
