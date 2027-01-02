import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, runMigrations } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { and, eq } from 'drizzle-orm';
import { MonthLifecycle } from '../src/domain/monthLifecycle.js';
import { loadBurnHistory } from '../src/domain/burnHistory.js';
import { loadRecommenderInputs } from '../src/domain/simulationService.js';

// Upgrade plan Phase 2: the recommender blends this period's spending pace with
// the user's past periods. Past periods with nothing logged are missing data.
describe('loadBurnHistory', () => {
  let userId;
  const months = {};

  beforeAll(async () => {
    await runMigrations();
    const app = createApp();
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: `burn_history_${Date.now()}@example.com`, password: 'Password123!' });
    expect(reg.status).toBe(201);
    userId = reg.body.data.user.id;

    for (const month of [1, 2, 3, 4]) {
      await MonthLifecycle.createMonth(userId, { year: 2032, month, openingBalance: 0, incomeAmount: 0, safetyFloor: 0 });
      months[month] = await db.query.months.findFirst({
        where: and(eq(s.months.userId, userId), eq(s.months.year, 2032), eq(s.months.month, month))
      });
    }
    const spend = (month, amount, extra = {}) => ({
      userId, monthId: months[month].id, name: 'Spend', amount, date: `2032-0${month}-05`, origin: 'spot', status: 'successful', ...extra
    });
    await db.insert(s.transactions).values([
      spend(1, 3100000), // Jan: 31,000 over 31 days = 1,000/day
      spend(3, 3100000), // Mar: 31,000 over 31 days = 1,000/day
      spend(3, 3100000, { status: 'cancelled' }) // not a spend
      // Feb: nothing logged
    ]);
  });

  afterAll(async () => {
    if (userId) await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it('returns daily rates of earlier periods, newest first, skipping empty ones', async () => {
    expect(await loadBurnHistory(userId, months[4])).toEqual([100000, 100000]);
  });

  it('has no history before the first period', async () => {
    expect(await loadBurnHistory(userId, months[1])).toEqual([]);
  });

  it('is part of the recommender inputs', async () => {
    const ctx = await loadRecommenderInputs(userId, months[4], { currentDay: 0 });
    expect(ctx.settings.burnHistory).toEqual([100000, 100000]);
  });
});
