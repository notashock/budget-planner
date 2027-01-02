import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { buildCashAllocation } from '@budget/engine';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// Today is pinned so whole months lie behind it and planned payments ahead.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-21T06:00:00Z'), shouldAdvanceTime: true });
afterAll(() => vi.useRealTimers());

const TODAY = '2026-11-21';
const rupees = (n) => n * 100;

// Wealth, Plan, Accounts and Goals must tell the same story, whatever the user did (ADR 0098).
describe('Wealth agrees with Plan, Accounts and Goals', () => {
  let app;
  const userIds = [];
  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp();
  });
  afterAll(async () => {
    if (userIds.length) await db.delete(s.users).where(inArray(s.users.id, userIds));
  });

  /** A new user with one bank account and, unless `month` is null, November. */
  async function person({ balance = 100000, floor = 20000, month = {} } = {}) {
    const reg = await request(app).post('/api/auth/register')
      .send({ email: `sync_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`, password: 'Password123!' });
    const auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const id = reg.body.data.user.id;
    userIds.push(id);
    const call = async (method, path, body) => {
      const req = request(app)[method](path.startsWith('/api') ? path : `/api/v1${path}`).set(auth);
      const res = await (body === undefined ? req : req.send(body));
      expect([200, 201], `${method} ${path}: ${JSON.stringify(res.body).slice(0, 300)}`).toContain(res.status);
      return res.body.data;
    };
    const bank = await call('post', '/accounts', { name: 'Main', type: 'bank', openingBalance: rupees(balance), isPrimary: true, openingBalanceDate: '2026-11-01' });
    if (month) {
      await call('post', '/api/months', {
        year: 2026, month: 11, openingBalance: rupees(balance), incomeAmount: 0, incomeCreditDay: 1, safetyFloor: rupees(floor), salaryAccountId: bank.id, ...month
      });
    }
    const goalPath = month ? '/periods/2026/11/goals' : '/goals';
    return {
      id, bank, call,
      spend: (name, amount, more = {}) => call('post', '/transactions', { name, amount: rupees(amount), origin: 'spot', category: 'Food', date: TODAY, accountId: bank.id, ...more }),
      plan: (name, amount, date, more = {}) => call('post', '/periods/2026/11/transactions', {
        name, status: 'planned', origin: 'planned', amount: rupees(amount), plannedAmount: rupees(amount), date, plannedDate: date, category: 'Utilities', accountId: bank.id, ...more
      }),
      goal: (name, amount, more = {}) => call('post', goalPath, { name, targetAmount: rupees(amount), priority: 1, fundingAccountId: bank.id, ...more }),
      goals: () => call('get', goalPath),
      hold: (body) => call('post', '/wealth/holdings', body),
      /** Three whole months behind us: 60,000 in, 25,000 needs, 15,000 wants. */
      history: () => db.insert(s.transactions).values(['2026-08', '2026-09', '2026-10'].flatMap((m) => [
        ['Pay', 60000, 'Salary', true], ['Rent', 25000, 'Rent', false], ['Shoes', 15000, 'Shopping', false]
      ].map(([name, amount, category, isIncome]) => ({
        userId: id, accountId: bank.id, status: 'successful', origin: 'spot', name, amount: rupees(amount), category, isIncome, date: `${m}-10`
      }))))
    };
  }

  /** Steps that spend less, not steps that use money. */
  const CUTS = ['trim', 'cards'];

  /** Reads every screen's figures and checks that they agree. Answers with Wealth's page and Plan's simulation. */
  async function check(p) {
    const [page, detail, summary] = [
      await p.call('get', '/wealth'), await p.call('get', '/periods/2026/11'), await p.call('get', '/periods/2026/11/summary')
    ];
    const { sheet, pattern, plan } = page;
    const { simulation } = detail;
    const v = simulation.safeVelocity;
    const kept = buildCashAllocation({
      todayBalance: simulation.todayBalance, committedUpcomingItems: v.committedUpcomingItems, safetyFloor: simulation.safetyFloor,
      goalReserve: v.goalReserve, heldReserve: v.heldReserve, cardReserve: v.cardReserve, freeSurplus: v.freeSurplus
    });
    // Plan's "Savings": the month's and the goal shares
    expect(sheet.minimumBalance).toBe(kept.floorReserve);
    expect(sheet.goalSavings).toBe(kept.goalSavings);
    expect(sheet.savings).toBe(sheet.minimumBalance + sheet.goalSavings);
    expect(simulation.savings).toBe(sheet.savings);
    // Plan and Wealth size the emergency fund alike, and the rows add up to the savings (ADR 0108)
    const fundLeft = page.emergencyFund?.left ?? null;
    expect(simulation.savingsFor === null).toBe(page.emergencyFund === null);
    if (simulation.savingsFor) {
      expect(simulation.savingsFor.reduce((sum, r) => sum + r.amount, 0)).toBe(sheet.savings);
      expect(simulation.savingsFor.find((r) => r.key === 'emergency')?.remaining ?? 0).toBe(fundLeft);
    }
    for (const a of Object.values(detail.accountSimulations)) {
      expect(a.savings).toBeLessThanOrEqual(Math.max(0, a.todayBalance));
      if (a.savingsFor) expect(a.savingsFor.reduce((sum, r) => sum + r.amount, 0)).toBe(a.savings);
    }
    expect(sheet.savings + sheet.everyday).toBe(sheet.inAccounts);
    expect(sheet.everyday).toBeGreaterThanOrEqual(0);
    expect(sheet.netWorth).toBe(sheet.owned - sheet.owed);
    // Accounts' net cash, plus only what Accounts can't see
    expect(sheet.netWorth - sheet.investments - sheet.assets + sheet.loans).toBe(summary.netWorth.total);
    // Each row opens to what it is made of
    const total = (lines) => lines.reduce((sum, line) => sum + line.amount, 0);
    expect(total(page.details.savings)).toBe(sheet.savings);
    expect(total(page.details.everyday)).toBe(sheet.everyday);
    expect(page.details.everyday.at(-1)).toEqual({ label: 'Free to spend', amount: kept.free });
    expect(total(page.details.held)).toBe(sheet.held);
    expect(total(page.details.lent)).toBe(sheet.lent);
    expect(total(page.details.logged)).toBe(sheet.loggedInvestments);
    // A month's needs, wants and income are the entries listed under them
    for (const m of page.months) {
      const entries = await p.call('get', `/reports/breakdown/${m.year}/${m.month}/entries`);
      const of = (part) => entries.filter((t) => t.part === part).reduce((sum, t) => sum + t.amount, 0);
      expect({ income: of('income'), needs: -of('need') || 0, wants: -of('want') || 0, invested: -of('invested') || 0 }, m.key)
        .toEqual({ income: m.income, needs: m.needs, wants: m.wants, invested: m.invested });
      expect(m.saved).toBe(m.income - m.needs - m.wants);
    }
    if (pattern) expect(page.months.map((m) => m.key)).toContain(page.shownMonth);
    // The steps share out one month's leftovers once
    if (plan) {
      const { emergencyFund: fund } = page;
      expect(fund).toMatchObject({ target: plan.reserveTarget, months: plan.reserveMonths, have: plan.reserve });
      expect(fund.monthly).toBe(plan.steps.find((step) => step.kind === 'reserve')?.monthly ?? 0);
      const of = (kind) => plan.steps.find((step) => step.kind === kind);
      const given = plan.steps.filter((step) => !CUTS.includes(step.kind)).reduce((total, step) => total + step.monthly, 0);
      expect(plan.monthly).toBe(Math.max(0, pattern.saved + CUTS.reduce((total, kind) => total + (of(kind)?.monthly || 0), 0)));
      expect(given).toBeLessThanOrEqual(plan.monthly);
      plan.steps.forEach((step) => expect([step.title, step.why, step.lines.length > 0].every(Boolean)).toBe(true));
      expect(plan.steps.reduce((total, step) => total + step.now, 0)).toBeLessThanOrEqual(sheet.minimumBalance + v.freeSurplus);
      if (of('goals')) expect(of('goals').needed).toBe(v.goalReserve);
      plan.steps.forEach((step) => expect(step.now + step.monthly).toBeGreaterThan(0));
    }
    return { page, sheet, plan, simulation, v, step: (kind) => plan?.steps.find((x) => x.kind === kind) };
  }

  it('a new month: the minimum balance is the savings', async () => {
    const { sheet, page } = await check(await person());
    expect(sheet).toMatchObject({ inAccounts: rupees(100000), savings: rupees(20000), everyday: rupees(80000) });
    expect(page.plan).toBeNull();
  });

  it('a minimum balance above the money there is keeps only what is there', async () => {
    const { sheet } = await check(await person({ balance: 12000, floor: 20000 }));
    expect(sheet).toMatchObject({ savings: rupees(12000), everyday: 0 });
  });

  it("a month without its own minimum uses the accounts' own", async () => {
    const p = await person({ floor: 0 });
    await p.call('patch', `/accounts/${p.bank.id}`, { minimumBalance: rupees(7000) });
    expect((await check(p)).sheet.savings).toBe(rupees(7000));
  });

  it('a goal without a date sets nothing aside; with one, its monthly share is on both screens', async () => {
    const p = await person();
    await p.history();
    const goal = await p.goal('Laptop', 90000);
    let now = await check(p);
    expect(now.sheet.goalSavings).toBe(0);
    expect(now.step('goals')).toMatchObject({ count: 1, needed: 0 });

    await p.call('patch', `/goals/${goal.id}`, { targetDate: '2027-04-10' }); // six months, November included
    now = await check(p);
    expect(now.sheet.goalSavings).toBe(rupees(15000));
    expect(now.step('goals')).toMatchObject({ needed: rupees(15000), monthly: rupees(14000) }); // the emergency fund's 6,000 goes first);
    expect((await p.goals())[0].targetDate).toBe('2027-04-10');

    await p.call('patch', `/goals/${goal.id}`, { name: 'Laptop 14' }); // leaves the date alone
    expect((await check(p)).sheet.goalSavings).toBe(rupees(15000));
    await p.call('patch', `/goals/${goal.id}`, { targetDate: null });
    expect((await check(p)).sheet.goalSavings).toBe(0);
  });

  it('several goals: dates ahead count, a past date and a deferred goal do not', async () => {
    const p = await person({ balance: 200000 });
    await p.history();
    await p.goal('Trip', 30000, { targetDate: '2027-01-31' }); // 10,000 a month
    await p.goal('Phone', 8000, { targetDate: '2026-11-30' }); // all of it now
    await p.goal('Old', 9000, { targetDate: '2026-10-05' });
    const later = await p.goal('Bike', 60000, { targetDate: '2027-04-30' });
    expect((await check(p)).sheet.goalSavings).toBe(rupees(28000));
    await p.call('post', `/goals/${later.id}/defer`, {});
    const { sheet, step } = await check(p);
    expect(sheet.goalSavings).toBe(rupees(18000));
    expect(step('goals').count).toBe(4);
  });

  it('goals need more than there is: they get what is left after bills and the minimum', async () => {
    const p = await person({ balance: 30000 });
    await p.goal('Car', 500000, { targetDate: '2026-12-31' });
    expect((await check(p)).sheet).toMatchObject({ minimumBalance: rupees(20000), goalSavings: rupees(10000), everyday: 0 });
  });

  it('a goal scheduled, bought and deleted moves through Plan and Wealth', async () => {
    const p = await person();
    await p.history();
    const goal = await p.goal('Camera', 20000, { targetDate: '2027-02-28' });
    expect((await check(p)).sheet.goalSavings).toBe(rupees(5000));

    // Scheduling plans it this month, not in February's, and it becomes a bill
    const { transaction } = await p.call('post', `/goals/${goal.id}/schedule`, {});
    expect(transaction.date.slice(0, 7)).toBe('2026-11');
    let now = await check(p);
    expect(now.sheet.goalSavings).toBe(0);
    expect(now.step('goals')).toBeUndefined();
    const before = now.sheet;

    // Bought: the money is gone, and a purchase is not an investment
    await p.call('post', `/transactions/${transaction.id}/pay`, { amount: rupees(20000), date: TODAY });
    now = await check(p);
    expect(now.sheet).toMatchObject({ inAccounts: before.inAccounts - rupees(20000), investments: 0 });
    expect((await p.goals())[0].status).toBe('achieved');

    const other = await p.goal('Desk', 6000, { targetDate: '2026-12-31' });
    expect((await check(p)).sheet.goalSavings).toBe(rupees(3000));
    await p.call('delete', `/goals/${other.id}`);
    expect((await check(p)).sheet.goalSavings).toBe(0);
  });

  it('a goal wanted within the month is scheduled on its own date', async () => {
    const p = await person();
    const goal = await p.goal('Gift', 2000, { targetDate: '2026-11-27' });
    const { transaction } = await p.call('post', `/goals/${goal.id}/schedule`, {});
    expect(transaction.date).toBe('2026-11-27');
  });

  it('bills due today and later are never suggested for a loan or investing', async () => {
    const p = await person({ balance: 120000 });
    await p.history();
    await p.hold({ kind: 'loan', type: 'personal', name: 'Loan', value: rupees(300000), rate: 16 });
    const free = (await check(p)).step('loan').now;
    expect(free).toBeGreaterThan(0);
    await p.plan('Fees', 60000, '2026-11-28');
    await p.plan('Rent', 15000, TODAY);
    const { sheet, step } = await check(p);
    expect(step('loan').now).toBeLessThan(free);
    expect(sheet.everyday).toBe(sheet.inAccounts - rupees(20000));
  });

  it('cards, held and lent money, and an overdrawn wallet', async () => {
    const p = await person();
    const wallet = await p.call('post', '/accounts', { name: 'Cash', type: 'wallet', walletType: 'physical', openingBalance: rupees(500), openingBalanceDate: '2026-11-01' });
    await p.spend('Taxi', 1200, { accountId: wallet.id });
    await p.call('post', '/person-funds', { personName: 'Asha', direction: 'held', amount: rupees(4000), date: TODAY, accountId: p.bank.id });
    await p.call('post', '/person-funds', { personName: 'Ravi', direction: 'lent', amount: rupees(3000), date: TODAY, accountId: p.bank.id });
    const card = await p.call('post', '/accounts', {
      name: 'Card', type: 'credit_card', creditLimit: rupees(100000), statementDay: 16, dueDay: 28, payFromAccountId: p.bank.id, currentOutstanding: 0, openingBalanceDate: '2026-10-01'
    });
    await p.spend('Flight', 9000, { accountId: card.id, date: '2026-11-05' });
    // The bill dated the 16th counts once it is generated (ADR 0104)
    const { openBill } = await p.call('get', `/cards/${card.id}`);
    expect((await check(p)).sheet.cardsOwed).toBe(0);
    await p.call('post', `/cards/statements/${openBill.statementId}/confirm`, {});
    await p.spend('Dinner', 700, { accountId: card.id }); // not billed yet: only a notice (ADR 0083)
    await p.plan('Music', 300, '2026-11-28', { accountId: card.id }); // planned on the card: not owed (ADR 0111)
    const { sheet, page } = await check(p);
    expect(sheet).toMatchObject({ overdrawn: rupees(700), held: rupees(4000), lent: rupees(3000), cardsOwed: rupees(9000) });
    expect(page.cards).toEqual([{ id: card.id, name: 'Card', owed: rupees(9000), planned: rupees(300) }]);
  });

  it('logged investments, a refund of one, and money moved between accounts', async () => {
    const p = await person();
    const worth = (await check(p)).sheet.netWorth;
    const sip = await p.spend('SIP', 5000, { category: 'Investment' });
    let { sheet, page } = await check(p);
    expect(page.details.logged).toEqual([{ label: 'SIP', amount: rupees(5000), on: TODAY }]);
    expect(sheet).toMatchObject({ investments: rupees(5000), inAccounts: rupees(95000), netWorth: worth });
    const second = await p.call('post', '/accounts', { name: 'Second', type: 'bank', openingBalance: 0, openingBalanceDate: '2026-11-01' });
    await p.call('post', '/transfers', { sourceAccountId: p.bank.id, destinationAccountId: second.id, amount: rupees(30000), date: TODAY });
    sheet = (await check(p)).sheet;
    expect(sheet).toMatchObject({ inAccounts: rupees(95000), investments: rupees(5000), netWorth: worth });
    await p.call('post', '/transactions', { name: 'SIP back', amount: -rupees(1000), origin: 'spot', category: 'Refund', date: TODAY, accountId: p.bank.id, refundTargetTransactionId: sip.id });
    ({ sheet, page } = await check(p));
    expect(sheet.loggedInvestments).toBe(rupees(4000));
    expect(page.details.logged.map((l) => l.amount).sort((a, b) => a - b)).toEqual([-rupees(1000), rupees(5000)]);
  });

  it('income that moves around, spending above income and a loan at once', async () => {
    const p = await person({ balance: 15000, floor: 10000 });
    const row = { userId: p.id, accountId: null, status: 'successful', origin: 'spot' };
    await db.insert(s.transactions).values([['2026-07', 20000], ['2026-08', 80000], ['2026-09', 30000], ['2026-10', 90000]].flatMap(([m, pay]) => [
      { ...row, name: 'Gig', amount: rupees(pay), isIncome: true, category: 'Income', date: `${m}-05`, accountId: p.bank.id },
      { ...row, name: 'Rent', amount: rupees(18000), isIncome: false, category: 'Rent', date: `${m}-06`, accountId: p.bank.id },
      { ...row, name: 'Shoes', amount: rupees(14000), isIncome: false, category: 'Shopping', date: `${m}-07`, accountId: p.bank.id }
    ]));
    await p.hold({ kind: 'loan', type: 'personal', name: 'Loan', value: rupees(50000), rate: 20 });
    await p.goal('Trip', 40000, { targetDate: '2027-02-10' });
    const { page, step } = await check(p);
    expect(page.pattern.isUneven).toBe(true);
    expect(step('trim')).toMatchObject({ name: 'Shopping' });
  });

  it('without months, savings are the default minimum and goals set nothing aside', async () => {
    const p = await person({ month: null, balance: 50000 });
    await p.call('patch', '/api/settings', { defaultSafetyFloor: rupees(8000) }).catch(() => p.call('put', '/api/settings', { defaultSafetyFloor: rupees(8000) }));
    await p.goal('Lamp', 2000, { targetDate: '2026-12-20' });
    const { sheet } = await p.call('get', '/wealth');
    expect(sheet).toMatchObject({ inAccounts: rupees(50000), savings: rupees(8000), goalSavings: 0, everyday: rupees(42000) });
  });

  it('nothing at all: no account, no month', async () => {
    const reg = await request(app).post('/api/auth/register').send({ email: `sync_none_${Date.now()}@example.com`, password: 'Password123!' });
    userIds.push(reg.body.data.user.id);
    const res = await request(app).get('/api/v1/wealth').set({ Authorization: `Bearer ${reg.body.data.token}` });
    expect(res.body.data).toMatchObject({ sheet: { inAccounts: 0, savings: 0, netWorth: 0 }, plan: null, accounts: [] });
  });

  it('reading Wealth writes nothing', async () => {
    const p = await person();
    await p.goal('Trip', 30000, { targetDate: '2027-01-31' });
    const rows = () => Promise.all([s.transactions, s.months, s.goals, s.accounts].map((t) => db.select().from(t).where(eq(t.userId, p.id))));
    const before = await rows();
    await p.call('get', '/wealth');
    expect(await rows()).toEqual(before);
  });

  it('every kind of entry lands under one part of its month, and people are named', async () => {
    const p = await person({ balance: 200000 });
    await p.history();
    const shoes = await p.spend('Boots', 9000, { category: 'Shopping', date: '2026-11-05' });
    await p.call('post', '/transactions', { name: 'Boots back', amount: -rupees(2000), origin: 'spot', category: 'Refund', date: TODAY, accountId: p.bank.id, refundTargetTransactionId: shoes.id });
    await p.spend('Lunch', 500);
    await p.spend('Vegetables', 300);
    await p.spend('Index fund', 5000, { category: 'Investment' });
    await p.call('post', '/person-funds', { personName: 'Asha', direction: 'held', amount: rupees(3000), accountId: p.bank.id, date: TODAY, note: 'Trip money', expectedSettleDate: '2026-12-05' });
    await p.call('post', '/person-funds', { personName: 'Ravi', direction: 'lent', amount: rupees(1000), accountId: p.bank.id, date: TODAY });
    const { page } = await check(p);
    const now = page.months.at(-1);
    expect(now).toMatchObject({ key: '2026-11', isRunning: true, needs: rupees(300), wants: rupees(7500), invested: rupees(5000) });
    expect(now.before).toMatchObject({ key: '2026-10', isSameDays: true, needs: rupees(25000), wants: rupees(15000) });
    expect(page.months.map((m) => m.key)).toEqual(['2026-09', '2026-10', '2026-11']); // August is recorded from the 10th
    expect(page.details.held).toEqual([{ label: 'Asha', amount: rupees(3000), note: 'Trip money', date: '2026-12-05' }]);
    expect(page.details.lent).toEqual([{ label: 'Ravi', amount: rupees(1000) }]);
    expect(page.details.everyday).toContainEqual({ label: 'Held for people', amount: rupees(3000) });
  });

  it('wants on a card that leave too little saved are asked to come down', async () => {
    const p = await person({ balance: 200000 });
    await p.history();
    const card = await p.call('post', '/accounts', { name: 'Card', type: 'credit_card', creditLimit: rupees(100000), statementDay: 5, dueDay: 25 });
    expect((await check(p)).step('cards')).toBeUndefined();
    await db.insert(s.transactions).values(['2026-08', '2026-09', '2026-10'].map((m) => ({
      userId: p.id, accountId: card.id, status: 'successful', origin: 'spot', name: 'Dinner', amount: rupees(12000), category: 'Food', isIncome: false, date: `${m}-12`
    })));
    // 60,000 in, 52,000 out: 8,000 saved of the 12,000 wanted
    const now = await check(p);
    expect(now.step('cards')).toMatchObject({ spends: rupees(12000), wants: rupees(12000), monthly: rupees(4000) });
    expect(now.step('trim')).toBeUndefined();
  });
});
