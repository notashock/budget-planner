import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, runMigrations } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { and, eq } from 'drizzle-orm';
import { MonthLifecycle } from '../src/domain/monthLifecycle.js';

// Upgrade plan Phase 3: the recommender scans a salary cycle on its own days and
// treats a future period as future, whatever day the client sends.
describe('purchase-date recommendation on a salary cycle', () => {
  let userId;

  beforeAll(async () => {
    await runMigrations();
    const app = createApp();
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: `recommender_cycle_${Date.now()}@example.com`, password: 'Password123!' });
    expect(reg.status).toBe(201);
    userId = reg.body.data.user.id;

    await MonthLifecycle.createMonth(userId, { year: 2033, month: 2, openingBalance: 10000000, incomeAmount: 0, safetyFloor: 0 });
    // A cycle named February that runs 26 Jan - 25 Feb
    await db.update(s.months)
      .set({ startDate: '2033-01-26', endDate: '2033-02-25' })
      .where(and(eq(s.months.userId, userId), eq(s.months.year, 2033), eq(s.months.month, 2)));
  });

  afterAll(async () => {
    if (userId) await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it('recommends the first day of a future cycle, ignoring the client day', async () => {
    const rec = await MonthLifecycle.recommendPurchaseDate(userId, 2033, 2, 100000, null, 15);
    expect(rec.feasible).toBe(true);
    expect(rec.recommendedDate).toBe('2033-01-26');
  });
});
