import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, and } from 'drizzle-orm';
import { db, pool, withTransaction, savepoint } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { MonthLifecycle } from '../src/domain/monthLifecycle.js';

// Multi-step money updates run as one database transaction (db/index.js).
describe('atomic money updates', () => {
  let userId;
  let accountId;

  beforeAll(async () => {
    const [user] = await db.insert(s.users).values({
      email: `atomic_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`,
      passwordHash: 'x'
    }).returning();
    userId = user.id;
    const [account] = await db.insert(s.accounts).values({
      userId, name: 'Main', type: 'bank', isPrimary: true, openingBalance: 100000
    }).returning();
    accountId = account.id;
    await MonthLifecycle.createMonth(userId, {
      year: 2031, month: 6, openingBalance: 100000, incomeAmount: 0, safetyFloor: 0,
      salaryAccountId: accountId, accountOpeningBalances: [{ accountId, amount: 100000 }]
    });
  });

  afterAll(async () => {
    await pool.query('DROP TRIGGER IF EXISTS trg_atomic_test_fail ON month_account_openings');
    await pool.query('DROP FUNCTION IF EXISTS atomic_test_fail()');
    if (userId) await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it('rolls back every write when the work throws', async () => {
    await expect(withTransaction(async () => {
      await db.update(s.accounts).set({ name: 'Renamed' }).where(eq(s.accounts.id, accountId));
      throw new Error('boom');
    })).rejects.toThrow('boom');
    const account = await db.query.accounts.findFirst({ where: eq(s.accounts.id, accountId) });
    expect(account.name).toBe('Main');
  });

  it('keeps the work when a savepoint inside it fails and the error is handled', async () => {
    await withTransaction(async () => {
      await db.update(s.accounts).set({ name: 'Kept' }).where(eq(s.accounts.id, accountId));
      await savepoint(() => db.execute('SELECT 1/0')).catch(() => null);
      // Without the savepoint this statement would fail: the transaction would be aborted
      await db.update(s.accounts).set({ institution: 'Bank' }).where(eq(s.accounts.id, accountId));
    });
    const account = await db.query.accounts.findFirst({ where: eq(s.accounts.id, accountId) });
    expect(account.name).toBe('Kept');
    expect(account.institution).toBe('Bank');
  });

  it('refuses to report success when a caught error aborted the transaction', async () => {
    await expect(withTransaction(async () => {
      await db.execute('SELECT 1/0').catch(() => null);
    })).rejects.toThrow('rolled back');
  });

  it('leaves no half-made month when a rollover fails part-way', async () => {
    // Fail the rollover after it has inserted July, while it writes July's openings
    await pool.query(`
      CREATE OR REPLACE FUNCTION atomic_test_fail() RETURNS trigger AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM months WHERE id = NEW.month_id AND user_id = '${userId}' AND month = 7) THEN
          RAISE EXCEPTION 'injected failure';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await pool.query(`CREATE TRIGGER trg_atomic_test_fail BEFORE INSERT ON month_account_openings
      FOR EACH ROW EXECUTE FUNCTION atomic_test_fail()`);

    await expect(MonthLifecycle.rolloverMonth(userId, 2031, 6, { carryBalance: true })).rejects.toThrow();

    const july = await db.query.months.findFirst({
      where: and(eq(s.months.userId, userId), eq(s.months.year, 2031), eq(s.months.month, 7))
    });
    expect(july).toBeUndefined();
    const june = await db.query.months.findFirst({
      where: and(eq(s.months.userId, userId), eq(s.months.year, 2031), eq(s.months.month, 6))
    });
    expect(june.isClosed).toBe(false);

    // With the fault gone, the same rollover goes through
    await pool.query('DROP TRIGGER trg_atomic_test_fail ON month_account_openings');
    await MonthLifecycle.rolloverMonth(userId, 2031, 6, { carryBalance: true });
    const julyAfter = await db.query.months.findFirst({
      where: and(eq(s.months.userId, userId), eq(s.months.year, 2031), eq(s.months.month, 7))
    });
    expect(julyAfter).toBeDefined();
  });
});
