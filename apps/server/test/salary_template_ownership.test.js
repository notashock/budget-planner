import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// A salary template may only pay into the user's own account.
describe('salary template receiving account ownership', () => {
  let app;
  const users = [];

  async function signUp(label) {
    const email = `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ email, password: 'Password123!' });
    expect(reg.status).toBe(201);
    const auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const acc = await request(app).post('/api/bank-accounts').set(auth)
      .send({ name: `${label} bank`, type: 'bank', openingBalance: 100000, isPrimary: true });
    expect(acc.status).toBe(201);
    users.push(reg.body.data.user.id);
    return { auth, userId: reg.body.data.user.id, accountId: acc.body.data.id };
  }

  let owner;
  let other;

  beforeAll(async () => {
    app = createApp();
    owner = await signUp('salary_owner');
    other = await signUp('salary_other');
  });

  afterAll(async () => {
    for (const id of users) await db.delete(s.users).where(eq(s.users.id, id));
  });

  it("refuses another user's account and saves no template", async () => {
    const res = await request(app).post('/api/salary-templates').set(other.auth).send({
      amount: 5000000, expectedCreditDay: 1, receivingAccountId: owner.accountId, periodType: 'calendar_month'
    });
    expect(res.status).toBe(400);

    const templates = await db.query.salaryTemplates.findMany({ where: eq(s.salaryTemplates.userId, other.userId) });
    expect(templates).toHaveLength(0);
  });

  it('refuses an account id that does not exist', async () => {
    const res = await request(app).post('/api/salary-templates').set(other.auth).send({
      amount: 5000000, expectedCreditDay: 1, receivingAccountId: '00000000-0000-4000-8000-000000000000', periodType: 'calendar_month'
    });
    expect(res.status).toBe(400);
  });

  it("accepts the user's own account", async () => {
    const res = await request(app).post('/api/salary-templates').set(other.auth).send({
      amount: 5000000, expectedCreditDay: 1, receivingAccountId: other.accountId, periodType: 'calendar_month'
    });
    expect(res.status).toBe(201);
  });
});
