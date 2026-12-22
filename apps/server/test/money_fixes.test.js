import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { runMigrations, pool } from '../src/db/index.js';

// The money and ownership gaps from the milestone 1 audit (G1 to G5, G7, G8), through the API.
// Every expected figure is what the accounts really hold.
const TODAY = '2026-12-22';

describe('Money fixes from the milestone 1 audit', () => {
  let app;
  let users = 0;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T06:00:00Z`), shouldAdvanceTime: true });
    await runMigrations();
    app = createApp();
  });
  afterAll(() => vi.useRealTimers());

  /** A new signed-in user, with helpers that return the response data. */
  async function newUser() {
    users += 1;
    const email = `money_${process.hrtime.bigint()}_${users}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ email, password: 'Password123!' });
    expect(reg.status).toBe(201);
    const auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const call = (method, path, body) => {
      const req = request(app)[method](path).set(auth);
      return body ? req.send(body) : req;
    };
    const ok = async (method, path, body) => {
      const res = await call(method, path, body);
      expect(res.status, `${method} ${path}: ${JSON.stringify(res.body.error || '')}`).toBeLessThan(300);
      return res.body.data ?? res.body;
    };
    return {
      id: reg.body.data.user.id,
      call,
      ok,
      account: (body) => ok('post', '/api/v1/accounts', body),
      balance: async (id) => {
        const { rows } = await pool.query('SELECT current_balance FROM accounts WHERE id = $1', [id]);
        return Number(rows[0].current_balance);
      },
      month: (year, month, body = {}) => ok('post', '/api/v1/periods', { year, month, incomeAmount: 0, safetyFloor: 0, unplannedAllowance: 0, ...body }),
      cycle: (year, month, startDate, endDate) => pool.query(
        'UPDATE months SET start_date = $1, end_date = $2 WHERE user_id = $3 AND year = $4 AND month = $5',
        [startDate, endDate, reg.body.data.user.id, year, month]
      ),
      plan: async (year, month) => ok('get', `/api/v1/periods/${year}/${month}`),
      spend: (body) => ok('post', '/api/v1/transactions', { name: 'Spend', date: TODAY, status: 'successful', ...body }),
      rows: async (where = 'true') => (await pool.query(`SELECT * FROM transactions WHERE user_id = $1 AND ${where} ORDER BY date, created_at`, [reg.body.data.user.id])).rows
    };
  }

  describe('G1: paying a planned card bill', () => {
    async function withPlannedBill() {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 10000000, isPrimary: true });
      await u.month(2026, 12);
      const card = await u.account({
        name: 'Visa', type: 'credit_card', creditLimit: 5000000, statementDay: 17, dueDay: 28,
        payFromAccountId: bank.id, currentOutstanding: 300000, openingBalanceDate: '2026-11-07'
      });
      const { statements } = await u.ok('get', `/api/v1/cards/${card.id}`);
      const { plannedTransaction } = await u.ok('post', `/api/v1/cards/statements/${statements[0].id}/confirm`, { amount: 300000, fromAccountId: bank.id });
      expect(plannedTransaction.id).toBeTruthy();
      return { u, bank, card, bill: plannedTransaction };
    }
    const openBills = (u) => u.rows("status = 'planned'");

    it('takes the money from the bank and clears the card', async () => {
      const { u, bank, card, bill } = await withPlannedBill();
      const paid = await u.ok('post', `/api/v1/transactions/${bill.id}/pay`, { amount: 300000, accountId: bank.id, date: TODAY });
      expect(paid).toMatchObject({ status: 'successful', origin: 'transfer', amount: 300000, destinationAccountId: card.id });
      expect(await u.balance(bank.id)).toBe(9700000);
      expect(await u.balance(card.id)).toBe(0);
      expect(await openBills(u)).toHaveLength(0);
      expect((await u.call('post', `/api/v1/transactions/${bill.id}/pay`, { amount: 300000 })).status).toBe(400);
    });

    it('keeps the rest planned after a part payment', async () => {
      const { u, bank, card, bill } = await withPlannedBill();
      await u.ok('post', `/api/v1/transactions/${bill.id}/pay`, { amount: 100000, accountId: bank.id, date: TODAY });
      expect(await u.balance(card.id)).toBe(-200000);
      expect((await openBills(u)).map((t) => Number(t.amount))).toEqual([200000]);
    });

    it('does the same when the bill is ticked as paid', async () => {
      const { u, bank, card, bill } = await withPlannedBill();
      await u.ok('put', `/api/items/${bill.id}`, { isPaid: true });
      expect(await u.balance(bank.id)).toBe(9700000);
      expect(await u.balance(card.id)).toBe(0);
      expect((await u.rows('transfer_id IS NOT NULL'))[0].date).toBe(TODAY);
    });
  });

  it('G2: deleting the salary takes it out of Plan too, and it can be logged again', async () => {
    const u = await newUser();
    const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 150000, isPrimary: true });
    await u.month(2026, 12, { incomeAmount: 5000000, incomeCreditDate: '2026-12-01', salaryAccountId: bank.id, openingBalance: 150000 });
    await u.ok('post', '/api/v1/periods/2026/12/credit-salary', { amount: 5000000, date: TODAY, accountId: bank.id, advance: false });
    expect((await u.plan(2026, 12)).simulation.todayBalance).toBe(5150000);

    const [salary] = await u.rows("origin = 'salary'");
    await u.ok('delete', `/api/v1/transactions/${salary.id}`);

    expect(await u.balance(bank.id)).toBe(150000);
    const plan = await u.plan(2026, 12);
    expect(plan.month).toMatchObject({ isSalaryCredited: false, salaryCreditedDate: null });
    expect(plan.simulation.todayBalance).toBe(150000);

    await u.ok('post', '/api/v1/periods/2026/12/credit-salary', { amount: 5000000, date: TODAY, accountId: bank.id, advance: false });
    expect(await u.balance(bank.id)).toBe(5150000);
    expect((await u.plan(2026, 12)).simulation.todayBalance).toBe(5150000);
  });

  describe('G3: editing an entry', () => {
    // December's cycle starts on 26 November
    async function withCycles() {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 1000000, isPrimary: true });
      const wallet = await u.account({ name: 'Cash', type: 'wallet', openingBalance: 0 });
      for (const m of [10, 11, 12]) await u.month(2026, m);
      await u.cycle(2026, 10, '2026-09-26', '2026-10-25');
      await u.cycle(2026, 11, '2026-10-26', '2026-11-25');
      await u.cycle(2026, 12, '2026-11-26', '2026-12-25');
      const { rows } = await pool.query('SELECT id, month FROM months WHERE user_id = $1', [u.id]);
      const monthNumber = (monthId) => rows.find((r) => r.id === monthId)?.month;
      return { u, bank, wallet, monthNumber };
    }

    it('keeps it in its cycle when the date is unchanged', async () => {
      const { u, bank, monthNumber } = await withCycles();
      const tx = await u.spend({ amount: 5000, accountId: bank.id, date: '2026-11-28' });
      expect(monthNumber(tx.monthId)).toBe(12);
      const edited = await u.ok('patch', `/api/v1/transactions/${tx.id}`, { name: 'Renamed', date: '2026-11-28' });
      expect(edited.name).toBe('Renamed');
      expect(monthNumber(edited.monthId)).toBe(12);
    });

    it('moves it to the cycle covering a new date, transfers included', async () => {
      const { u, bank, wallet, monthNumber } = await withCycles();
      const tx = await u.spend({ amount: 5000, accountId: bank.id, date: '2026-12-10' });
      const edited = await u.ok('patch', `/api/v1/transactions/${tx.id}`, { date: '2026-11-28' });
      expect(monthNumber(edited.monthId)).toBe(12);
      const earlier = await u.ok('patch', `/api/v1/transactions/${tx.id}`, { date: '2026-10-28' });
      expect(monthNumber(earlier.monthId)).toBe(11);

      const transfer = await u.ok('post', '/api/v1/transfers', { amount: 100, date: '2026-12-10', sourceAccountId: bank.id, destinationAccountId: wallet.id });
      const moved = await u.ok('patch', `/api/v1/transfers/${transfer.id}`, { date: '2026-10-28' });
      expect(monthNumber(moved.monthId)).toBe(11);
      const [mirror] = await u.rows('transfer_id IS NOT NULL');
      expect(monthNumber(mirror.month_id)).toBe(11);
    });

    it('refuses to move it into a closed month', async () => {
      const { u, bank } = await withCycles();
      const tx = await u.spend({ amount: 5000, accountId: bank.id, date: '2026-12-10' });
      await pool.query("UPDATE months SET is_closed = true, closed_at = now(), closing_balances = '{}' WHERE user_id = $1 AND month = 11", [u.id]);
      const res = await u.call('patch', `/api/v1/transactions/${tx.id}`, { date: '2026-10-28' });
      expect(res.status).toBe(400);
    });
  });

  describe('G4: starting the next month', () => {
    async function withPlans() {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 1000000, isPrimary: true });
      await u.month(2026, 12, { openingBalance: 1000000, accountOpeningBalances: [{ accountId: bank.id, amount: 1000000 }] });
      await u.spend({ amount: 50000, accountId: bank.id });
      const plan = (body) => u.ok('post', '/api/v1/periods/2026/12/transactions', { status: 'planned', origin: 'planned', accountId: bank.id, ...body });
      const oneTime = await plan({ name: 'Insurance', amount: 200000, date: '2026-12-30' });
      const monthly = await plan({ name: 'Rent', amount: 100000, date: '2026-12-28', recurrence: 'monthly', dayOfMonth: 28 });
      return { u, bank, oneTime, monthly };
    }
    const januaryPlans = async (u) => (await u.plan(2027, 1)).transactions
      .filter((t) => t.status === 'planned').map((t) => [t.name, t.date, Number(t.amount)]).sort();

    it('carries unpaid plans, and opens with what the bank holds', async () => {
      const { u, bank } = await withPlans();
      const res = await u.ok('post', '/api/v1/periods/2026/12/rollover', { carryBalance: true, rolloverUnpaidOneTimeItems: true });
      expect(res.month.openingBalance).toBe(950000);
      expect(res.month.accountOpeningBalances).toMatchObject([{ accountId: bank.id, amount: 950000 }]);
      expect(await januaryPlans(u)).toEqual([['Insurance', '2027-01-28', 200000], ['Rent', '2027-01-28', 100000]]);
      // Opening less the two bills, each counted once
      expect((await u.plan(2027, 1)).simulation.endingBalance).toBe(650000);

      // Again: nothing is added twice
      await u.ok('post', '/api/v1/periods/2026/12/rollover', { carryBalance: true, rolloverUnpaidOneTimeItems: true });
      expect(await januaryPlans(u)).toHaveLength(2);
    });

    it('leaves one-time plans behind when not asked, and a late payment lowers the opening once', async () => {
      const { u, bank, oneTime } = await withPlans();
      await u.ok('post', '/api/v1/periods/2026/12/rollover', { carryBalance: true, rolloverUnpaidOneTimeItems: false });
      expect(await januaryPlans(u)).toEqual([['Rent', '2027-01-28', 100000]]);
      await u.ok('post', `/api/v1/transactions/${oneTime.id}/pay`, { amount: 200000, date: TODAY, accountId: bank.id });
      expect(await u.balance(bank.id)).toBe(750000);
      expect((await u.plan(2027, 1)).month.openingBalance).toBe(750000);
    });
  });

  describe('G5: archiving an account', () => {
    it('is refused while it holds money, and Plan matches the accounts once it is emptied', async () => {
      const u = await newUser();
      const main = await u.account({ name: 'Main', type: 'bank', openingBalance: 50000, isPrimary: true });
      const old = await u.account({ name: 'Old', type: 'bank', openingBalance: 5050000 });
      await u.month(2026, 12, {
        openingBalance: 5100000,
        accountOpeningBalances: [{ accountId: main.id, amount: 50000 }, { accountId: old.id, amount: 5050000 }]
      });

      for (const res of [
        await u.call('delete', `/api/v1/accounts/${old.id}`),
        await u.call('patch', `/api/v1/accounts/${old.id}`, { isArchived: true })
      ]) {
        expect(res.status).toBe(400);
        expect(res.body.error.message).toBe('Old still holds 50,500.00. Move the money to another account, then archive it.');
        expect(res.body.error.details.reason).toBe('ACCOUNT_NOT_EMPTY');
      }

      await u.ok('post', '/api/v1/transfers', { amount: 5050000, date: TODAY, sourceAccountId: old.id, destinationAccountId: main.id });
      await u.ok('delete', `/api/v1/accounts/${old.id}`);
      expect(await u.balance(main.id)).toBe(5100000);
      const plan = await u.plan(2026, 12);
      expect(plan.simulation.todayBalance).toBe(5100000);
      expect(plan.bankAccounts.map((a) => a.id)).toEqual([main.id]);
      expect(Object.keys(plan.accountSimulations)).toEqual([main.id]);
    });

    it('is refused for a card that still has a bill to pay', async () => {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 1000000, isPrimary: true });
      const card = await u.account({ name: 'Visa', type: 'credit_card', creditLimit: 5000000, statementDay: 5, dueDay: 25, currentOutstanding: 30000 });
      const res = await u.call('delete', `/api/v1/accounts/${card.id}`);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('300.00 to pay');
      await u.ok('post', '/api/v1/transfers', { amount: 30000, date: TODAY, sourceAccountId: bank.id, destinationAccountId: card.id });
      await u.ok('delete', `/api/v1/accounts/${card.id}`);
    });
  });

  describe('G7: actions at the same moment', () => {
    it('keeps the balance right', async () => {
      const u = await newUser();
      // Two at a time: a third save, arriving later, would put the balance right again and hide it
      for (let i = 0; i < 6; i += 1) {
        const wallet = await u.account({ name: `Cash ${i}`, type: 'wallet', openingBalance: 100000 });
        await Promise.all([1, 2].map(() => u.spend({ amount: 100, accountId: wallet.id })));
        expect(await u.balance(wallet.id)).toBe(99800);
      }
    });

    it('moves money both ways without an error', async () => {
      const u = await newUser();
      const a = await u.account({ name: 'A', type: 'bank', openingBalance: 100000 });
      const b = await u.account({ name: 'B', type: 'bank', openingBalance: 100000 });
      const move = (from, to) => u.ok('post', '/api/v1/transfers', { amount: 100, date: TODAY, sourceAccountId: from.id, destinationAccountId: to.id });
      for (let i = 0; i < 6; i += 1) await Promise.all([move(a, b), move(b, a)]);
      expect([await u.balance(a.id), await u.balance(b.id)]).toEqual([100000, 100000]);
    });

    it('logs one salary', async () => {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 0, isPrimary: true });
      await u.month(2026, 12, { incomeAmount: 5000000, salaryAccountId: bank.id });
      await Promise.all([1, 2, 3].map(() => u.call('post', '/api/v1/periods/2026/12/credit-salary', { amount: 5000000, date: TODAY, accountId: bank.id, advance: false })));
      expect(await u.rows("origin = 'salary'")).toHaveLength(1);
      expect(await u.balance(bank.id)).toBe(5000000);
    });

    it('refunds a spend once', async () => {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 100000, isPrimary: true });
      await u.month(2026, 12);
      const spend = await u.spend({ amount: 10000, accountId: bank.id });
      const refund = (path) => u.call('post', path, { name: 'Refund', amount: -10000, accountId: bank.id, date: TODAY, status: 'successful', refundTargetTransactionId: spend.id });
      const results = await Promise.all([
        refund('/api/v1/periods/2026/12/transactions'), refund('/api/v1/periods/2026/12/transactions'), refund('/api/v1/transactions')
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400]);
      expect(await u.balance(bank.id)).toBe(100000);
    });
  });

  describe("G8: other people's records", () => {
    it("can't be reached from an entry", async () => {
      const [u, victim] = [await newUser(), await newUser()];
      const mine = await u.account({ name: 'Mine', type: 'wallet', openingBalance: 100000 });
      const theirs = await victim.account({ name: 'Theirs', type: 'wallet', openingBalance: 500000 });
      const theirBank = await victim.account({ name: 'Bank', type: 'bank', openingBalance: 500000 });
      await u.month(2026, 12);
      await victim.month(2026, 12);
      const transfer = await victim.ok('post', '/api/v1/transfers', { amount: 1000, date: TODAY, sourceAccountId: theirBank.id, destinationAccountId: theirs.id });
      const goal = await victim.ok('post', '/api/v1/periods/2026/12/goals', { name: 'Trip', targetAmount: 1000 });
      const { rows: [{ id: monthId }] } = await pool.query('SELECT id FROM months WHERE user_id = $1', [victim.id]);
      const tx = await u.spend({ amount: 100, accountId: mine.id });

      const spend = { name: 'x', amount: 100, accountId: mine.id, date: TODAY, status: 'successful' };
      const goalId = goal.id || goal._id;
      const attempts = [
        ['patch', `/api/v1/transactions/${tx.id}`, { accountId: theirs.id }],
        ['patch', `/api/v1/transactions/${tx.id}`, { destinationAccountId: theirs.id }],
        ['post', '/api/v1/transactions', { ...spend, transferId: transfer.id, origin: 'transfer', destinationAccountId: mine.id, sourceAccountId: mine.id }],
        ['post', '/api/v1/periods/2026/12/transactions', { ...spend, transferId: transfer.id }],
        ['post', '/api/v1/periods/2026/12/transactions', { ...spend, status: 'planned', origin: 'goal', goalId }],
        ['post', '/api/v1/transactions', { ...spend, goalId }],
        ['post', '/api/v1/transactions', { ...spend, monthId }]
      ];
      for (const [method, path, body] of attempts) {
        expect((await u.call(method, path, body)).status, `${method} ${path} ${JSON.stringify(body)}`).toBe(400);
      }

      expect(await victim.balance(theirs.id)).toBe(501000);
      const { rows: transfers } = await pool.query('SELECT 1 FROM transfers WHERE id = $1', [transfer.id]);
      expect(transfers).toHaveLength(1);
      const { rows: [g] } = await pool.query('SELECT status FROM goals WHERE id = $1', [goalId]);
      expect(g.status).toBe('logged');
      expect(await u.balance(mine.id)).toBe(99900);
    });
  });

  // Ashok, 22 Dec: "2 transactions before the salary log and 2 after, both should land in their respective cycles"
  describe('Payday: the moment the salary is logged splits the day', () => {
    const PAYDAY = '2026-11-30';
    afterEach(() => vi.setSystemTime(new Date(`${TODAY}T06:00:00Z`)));

    async function onPayday({ nextStarted = false } = {}) {
      vi.setSystemTime(new Date(`${PAYDAY}T04:00:00Z`));
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 1000000, isPrimary: true });
      const wallet = await u.account({ name: 'Cash', type: 'wallet', openingBalance: 100000 });
      await u.month(2026, 11, { incomeAmount: 5000000, incomeCreditDate: '2026-10-30', salaryAccountId: bank.id });
      await u.cycle(2026, 11, '2026-10-30', '2026-11-29');
      if (nextStarted) {
        await u.month(2026, 12, { incomeAmount: 5000000, incomeCreditDate: PAYDAY, salaryAccountId: bank.id });
        await u.cycle(2026, 12, PAYDAY, '2026-12-29');
      }
      const person = await u.ok('post', '/api/v1/person-funds', { personName: 'Ravi', direction: 'held' });
      const fundId = (person.fund || person).id;
      const logAll = async (tag, viewed) => {
        await u.spend({ name: `${tag} global`, amount: 100, date: PAYDAY, accountId: bank.id });
        await u.ok('post', `/api/months/2026/${viewed}/transactions`, { name: `${tag} viewed`, amount: 100, date: PAYDAY, origin: 'spot', status: 'successful', accountId: bank.id });
        await u.ok('post', '/api/v1/transfers', { sourceAccountId: bank.id, destinationAccountId: wallet.id, amount: 100, date: PAYDAY, note: `${tag} transfer` });
        await u.ok('post', `/api/v1/person-funds/${fundId}/entries`, { origin: 'held_in', amount: 100, date: PAYDAY, accountId: bank.id, name: `${tag} held`, allowDuplicate: true, year: 2026, month: viewed });
      };
      const cycles = async (tag) => {
        const { rows } = await pool.query(
          `SELECT m.month FROM transactions t LEFT JOIN months m ON m.id = t.month_id
           WHERE t.user_id = $1 AND (t.name LIKE $2 OR t.note LIKE $2)`, [u.id, `${tag}%`]);
        return rows.map((r) => r.month);
      };
      const logSalary = async () => {
        vi.setSystemTime(new Date(`${PAYDAY}T07:00:00Z`));
        await u.ok('post', `/api/v1/periods/2026/${nextStarted ? 12 : 11}/credit-salary`, { amount: 5000000, date: PAYDAY, accountId: bank.id, advance: false });
        vi.setSystemTime(new Date(`${PAYDAY}T09:00:00Z`));
      };
      return { u, bank, logAll, cycles, logSalary };
    }

    it.each([[false], [true]])('puts entries on the right side (next cycle already started: %s)', async (nextStarted) => {
      const { u, bank, logAll, cycles, logSalary } = await onPayday({ nextStarted });
      if (!nextStarted) {
        // The first cycle has its own salary, so payday pays the next one
        await pool.query(`INSERT INTO transactions (user_id, month_id, name, origin, status, category, amount, date, is_income, account_id)
          SELECT $1, id, 'Monthly Salary', 'salary', 'successful', 'Salary', 5000000, '2026-10-30', true, $2 FROM months WHERE user_id = $1 AND month = 11`, [u.id, bank.id]);
        await pool.query("UPDATE months SET is_salary_credited = true, salary_credited_date = '2026-10-30' WHERE user_id = $1 AND month = 11", [u.id]);
      }
      await logAll('Morning', nextStarted ? 12 : 11);
      expect(await cycles('Morning')).toEqual([11, 11, 11, 11]);
      const before = await u.balance(bank.id);

      await logSalary();
      expect(await cycles('Monthly Salary')).toContain(12);
      expect(await u.balance(bank.id)).toBe(before + 5000000);
      await logAll('Evening', 12);
      expect(await cycles('Evening')).toEqual([12, 12, 12, 12]);
      expect(await cycles('Morning')).toEqual([11, 11, 11, 11]);
    });

    it('keeps to the time an entry was logged when its date is corrected to payday', async () => {
      const { u, bank, cycles, logSalary } = await onPayday({ nextStarted: true });
      const early = await u.spend({ name: 'Early', amount: 100, date: '2026-11-28', accountId: bank.id });
      await logSalary();
      const late = await u.spend({ name: 'Late', amount: 100, date: '2026-11-28', accountId: bank.id });
      for (const t of [early, late]) await u.ok('patch', `/api/v1/transactions/${t.id}`, { date: PAYDAY });
      expect(await cycles('Early')).toEqual([11]);
      expect(await cycles('Late')).toEqual([12]);
    });

    it('leaves a plan dated on payday in the cycle it was made for', async () => {
      const { u, bank, cycles } = await onPayday({ nextStarted: true });
      await u.ok('post', '/api/months/2026/12/transactions', { name: 'Rent', amount: 100, plannedDate: PAYDAY, origin: 'planned', status: 'planned', accountId: bank.id });
      expect(await cycles('Rent')).toEqual([12]);
    });
  });

  it('sends when a settled entry was logged, on its row and in the plan timeline, but not for a plan', async () => {
    const u = await newUser();
    const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 100000, isPrimary: true });
    await u.month(2026, 12);
    const spend = await u.spend({ amount: 100, accountId: bank.id });
    const bill = await u.ok('post', '/api/v1/periods/2026/12/transactions', { name: 'Bill', amount: 100, plannedDate: TODAY, origin: 'planned', status: 'planned', accountId: bank.id });
    await u.ok('post', `/api/v1/transactions/${bill.id}/pay`, { amount: 100, accountId: bank.id, date: TODAY });

    const { transactions, simulation } = await u.plan(2026, 12);
    const loggedAt = transactions.find((t) => t.id === spend.id).loggedAt;
    expect(loggedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d/);
    expect(simulation.events.find((e) => e.transactionId === spend.id).loggedAt).toBe(loggedAt);
    expect(transactions.find((t) => t.id === bill.id).loggedAt).toBeNull();
  });
});
