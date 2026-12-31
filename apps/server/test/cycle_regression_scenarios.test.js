import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { eq, and } from 'drizzle-orm';

describe('Cycle carryover, safetyFloor, held/goals, and cross-year regression scenarios', () => {
  let app;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-11-30T06:00:00Z'), shouldAdvanceTime: true });
    await ensureDatabaseInitialized();
    app = createApp();
  });
  afterAll(() => vi.useRealTimers());

  async function setupUser(defaultSafetyFloor = 150000) {
    const email = `reg_scen_${Date.now()}_${Math.random()}@example.com`;
    const reg = await request(app).post('/api/auth/register')
      .send({ email, password: 'Password123!' });
    const auth = `Bearer ${reg.body.data.token}`;
    const userId = reg.body.data.user.id;

    const salaryAcc = (await request(app).post('/api/bank-accounts').set('Authorization', auth)
      .send({ name: 'Salary', type: 'bank', accountType: 'salary', openingBalance: 100000, isPrimary: true })).body.data;
    const personalAcc = (await request(app).post('/api/bank-accounts').set('Authorization', auth)
      .send({ name: 'Personal', type: 'bank', accountType: 'savings', openingBalance: 250000 })).body.data;

    await db.update(s.settings).set({ defaultSafetyFloor }).where(eq(s.settings.userId, userId));

    await request(app).post('/api/months').set('Authorization', auth).send({
      year: 2030,
      month: 11,
      openingBalance: 350000,
      incomeAmount: 500000,
      incomeCreditDate: '2030-10-30',
      safetyFloor: 500000,
      salaryAccountId: salaryAcc.id,
      accountOpeningBalances: [
        { accountId: salaryAcc.id, amount: 100000 },
        { accountId: personalAcc.id, amount: 250000 }
      ]
    });

    const nov = await db.query.months.findFirst({
      where: and(eq(s.months.userId, userId), eq(s.months.year, 2030), eq(s.months.month, 11))
    });
    await db.insert(s.transactions).values({
      userId, monthId: nov.id, name: 'Monthly Salary', origin: 'salary', status: 'successful',
      category: 'Salary', amount: 500000, date: '2030-10-30', isIncome: true, accountId: salaryAcc.id
    });
    await db.update(s.months).set({ isSalaryCredited: true, salaryCreditedDate: '2030-10-30' }).where(eq(s.months.id, nov.id));

    return { auth, email, userId, salaryAcc, personalAcc, nov };
  }

  it('carries multi-account balances, deferred goals, held context, and grows the minimum balance', async () => {
    const { auth, userId, salaryAcc, personalAcc, nov } = await setupUser(150000);

    // Spend 50000 from Personal, and receive 30000 held_in into Salary
    await request(app).post('/api/months/2030/11/transactions').set('Authorization', auth)
      .send({ name: 'Dinner', amount: 50000, date: '2030-11-15', origin: 'spot', status: 'successful', accountId: personalAcc.id, category: 'Food' });
    await db.insert(s.transactions).values({
      userId, monthId: nov.id, name: 'Held for friend', origin: 'held_in', status: 'successful',
      category: 'Held', amount: 30000, date: '2030-11-20', isIncome: false, accountId: salaryAcc.id
    });

    const [deferredGoal] = await db.insert(s.goals).values({
      userId, monthId: nov.id, name: 'Charger', targetAmount: 100000, targetDate: '2030-12-20', status: 'deferred'
    }).returning();

    const credit = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 600000, date: '2030-11-30' });
    expect(credit.status).toBe(200);

    const dec = credit.body.data.advancedMonth;
    expect(dec.startDate).toBe('2030-11-30');
    // November's 500000, raised by the 300000 left above it less the 50000 gap (the 30000 held is not the user's to save)
    expect(dec.safetyFloor).toBe(750000);
    // Salary: 100000 + 500000 + 30000 (held) = 630000; Personal: 250000 - 50000 = 200000; Total = 830000
    expect(dec.openingBalance).toBe(830000);

    const decDetail = await request(app).get('/api/months/2030/12').set('Authorization', auth);
    expect(decDetail.status).toBe(200);
    const openings = decDetail.body.data.month.accountOpeningBalances;
    expect(openings.find((o) => o.accountId === salaryAcc.id)?.amount).toBe(630000);
    expect(openings.find((o) => o.accountId === personalAcc.id)?.amount).toBe(200000);
    expect(decDetail.body.data.simulation.safeVelocity.heldReserve).toBe(30000);

    const movedGoal = await db.query.goals.findFirst({ where: eq(s.goals.id, deferredGoal.id) });
    expect(movedGoal.monthId).toBe(dec.id);
  });

  it('rolloverMonth carries the minimum balance on, and does not raise it', async () => {
    const { auth } = await setupUser(200000);
    const r1 = await request(app).post('/api/months/2030/11/rollover').set('Authorization', auth)
      .send({ carryBalance: true });
    expect(r1.status).toBe(201);
    expect(r1.body.data.month.safetyFloor).toBe(500000);
  });

  it('cross-year salary credit on Dec 30 opens Jan of next year with carried balances', async () => {
    const { auth, email } = await setupUser(100000);
    const decRes = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 500000, date: '2030-11-30' });
    expect(decRes.status).toBe(200);

    vi.setSystemTime(new Date('2030-12-30T06:00:00Z'));
    const relogin = await request(app).post('/api/auth/login').send({ email, password: 'Password123!' });
    const freshAuth = `Bearer ${relogin.body.data.token}`;
    const janRes = await request(app).post('/api/months/2030/12/credit-salary').set('Authorization', freshAuth)
      .send({ amount: 550000, date: '2030-12-30' });
    expect(janRes.status).toBe(200);
    expect(janRes.body.data.advancedMonth).toMatchObject({
      year: 2031,
      month: 1,
      startDate: '2030-12-30',
      incomeAmount: 550000,
      // 500000 raised to 800000 for December, then by December's 550000 left over less a tenth
      safetyFloor: 1295000
    });
    expect(janRes.body.data.advancedMonth.openingBalance).toBeGreaterThan(0);
  });

  it('excludes held_return settled on new cycle startDate in prior month from heldReserve', async () => {
    vi.setSystemTime(new Date('2030-11-30T06:00:00Z'));
    const { auth, userId, salaryAcc, nov } = await setupUser(150000);

    // Held in Oct 31, returned on Nov 30 (same date Dec cycle starts) under Nov month_id
    await db.insert(s.transactions).values([
      {
        userId, monthId: nov.id, name: 'Held for Rithin', origin: 'held_in', status: 'successful',
        category: 'Held', amount: 859900, date: '2030-10-31', isIncome: false, accountId: salaryAcc.id
      },
      {
        userId, monthId: nov.id, name: 'Returned to Rithin', origin: 'held_return', status: 'successful',
        category: 'Held', amount: 859900, date: '2030-11-30', isIncome: false, accountId: salaryAcc.id
      }
    ]);

    const credit = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 600000, date: '2030-11-30' });
    expect(credit.status).toBe(200);

    const decDetail = await request(app).get('/api/months/2030/12').set('Authorization', auth);
    expect(decDetail.status).toBe(200);
    expect(decDetail.body.data.simulation.safeVelocity.heldReserve).toBe(0);
  });

  it('shows unbilled card spending in Nov until Nov-Dec starts, then moves it to Nov-Dec only', async () => {
    vi.setSystemTime(new Date('2030-11-25T06:00:00Z'));
    const { auth, salaryAcc } = await setupUser(100000);

    const cardRes = await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Pixel Card',
      type: 'credit_card',
      creditLimit: 5000000,
      statementDay: 1,
      dueDay: 21,
      payFromAccountId: salaryAcc.id,
      currentOutstanding: 750000
    });
    expect(cardRes.status).toBe(201);

    // Before Nov-Dec starts: Nov owns the 750000 unbilled card spending
    const novBefore = await request(app).get('/api/months/2030/11').set('Authorization', auth);
    expect(novBefore.status).toBe(200);
    expect(novBefore.body.data.simulation.cardUnbilled).toBe(750000);

    // Nov-Dec starts on Nov 30
    vi.setSystemTime(new Date('2030-11-30T06:00:00Z'));
    const credit = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 600000, date: '2030-11-30' });
    expect(credit.status).toBe(200);

    const decDetail = await request(app).get('/api/months/2030/12').set('Authorization', auth);
    expect(decDetail.body.data.simulation.cardUnbilled).toBe(750000);

    const novAfter = await request(app).get('/api/months/2030/11').set('Authorization', auth);
    expect(novAfter.body.data.simulation.cardUnbilled).toBe(0);
  });

  it('confirming a draft card bill schedules a planned transaction on a recommended date between bill date and due date', async () => {
    vi.setSystemTime(new Date('2030-11-05T06:00:00Z'));
    const { auth, userId, salaryAcc } = await setupUser(100000);

    const cardRes = await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'HDFC Card',
      type: 'credit_card',
      creditLimit: 5000000,
      statementDay: 1,
      dueDay: 21,
      payFromAccountId: salaryAcc.id,
      currentOutstanding: 0
    });
    const card = cardRes.body.data;

    // Create a draft statement for Nov 1 -> due Nov 21
    const [stmt] = await db.insert(s.cardStatements).values({
      userId,
      accountId: card.id,
      cycleStart: '2030-10-02',
      cycleEnd: '2030-11-01',
      dueDate: '2030-11-21',
      newSpend: 750000,
      computedAmount: 750000,
      status: 'draft'
    }).returning();

    const confirmRes = await request(app).post(`/api/v1/cards/statements/${stmt.id}/confirm`).set('Authorization', auth).send({});
    expect(confirmRes.status).toBe(200);
    const { plannedTransaction, recommendedDate } = confirmRes.body.data;
    expect(recommendedDate >= '2030-11-01' && recommendedDate <= '2030-11-21').toBe(true);
    expect(plannedTransaction).toMatchObject({
      name: 'HDFC Card bill',
      status: 'planned',
      origin: 'planned',
      amount: 750000,
      date: recommendedDate,
      accountId: salaryAcc.id,
      destinationAccountId: card.id
    });

    // Re-confirming with an explicit plannedDate updates the same planned tx without duplicating
    const reconfirm = await request(app).post(`/api/v1/cards/statements/${stmt.id}/confirm`).set('Authorization', auth)
      .send({ plannedDate: '2030-11-15' });
    expect(reconfirm.status).toBe(200);
    expect(reconfirm.body.data.plannedTransaction.id).toBe(plannedTransaction.id);
    expect(reconfirm.body.data.plannedTransaction.date).toBe('2030-11-15');
  });

  it('dynamically reduces unbilled card spending on partial/full payments and across multiple cards with different cycles', async () => {
    vi.setSystemTime(new Date('2030-11-30T06:00:00Z'));
    const { auth, salaryAcc } = await setupUser(100000);

    const cardA = (await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Card A', type: 'credit_card', creditLimit: 5000000, statementDay: 1, dueDay: 21, payFromAccountId: salaryAcc.id, currentOutstanding: 500000
    })).body.data;
    const cardB = (await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Card B', type: 'credit_card', creditLimit: 5000000, statementDay: 15, dueDay: 5, payFromAccountId: salaryAcc.id, currentOutstanding: 250000
    })).body.data;

    await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 600000, date: '2030-11-30' });

    const beforePay = await request(app).get('/api/months/2030/12').set('Authorization', auth);
    expect(beforePay.body.data.simulation.cardUnbilled).toBe(750000);

    // Partial payment of 200000 on Card A
    await request(app).post('/api/v1/transfers').set('Authorization', auth).send({
      sourceAccountId: salaryAcc.id, destinationAccountId: cardA.id, amount: 200000, date: '2030-11-30', note: 'Partial A'
    });
    const afterPartial = await request(app).get('/api/months/2030/12').set('Authorization', auth);
    expect(afterPartial.body.data.simulation.cardUnbilled).toBe(550000);

    // Full payoff of both cards
    await request(app).post('/api/v1/transfers').set('Authorization', auth).send({
      sourceAccountId: salaryAcc.id, destinationAccountId: cardA.id, amount: 300000, date: '2030-11-30', note: 'Payoff A'
    });
    await request(app).post('/api/v1/transfers').set('Authorization', auth).send({
      sourceAccountId: salaryAcc.id, destinationAccountId: cardB.id, amount: 250000, date: '2030-11-30', note: 'Payoff B'
    });
    const afterFull = await request(app).get('/api/months/2030/12').set('Authorization', auth);
    expect(afterFull.body.data.simulation.cardUnbilled).toBe(0);
  });

  it('recommendBillPayDate picks salary date inside [cycleEnd, dueDate] and falls back to dueDate otherwise', async () => {
    vi.setSystemTime(new Date('2030-11-30T06:00:00Z'));
    const { auth, userId, salaryAcc } = await setupUser(100000);

    // Credit Dec salary on Nov 30 so Nov 30 is in [2030-11-25, 2030-12-15]
    const creditRes = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 600000, date: '2030-11-30' });
    expect(creditRes.status).toBe(200);

    const card = (await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Salary Window Card', type: 'credit_card', creditLimit: 5000000, statementDay: 25, dueDay: 15, payFromAccountId: salaryAcc.id, currentOutstanding: 0
    })).body.data;

    const [stmtWithSalary] = await db.insert(s.cardStatements).values({
      userId, accountId: card.id, cycleStart: '2030-10-26', cycleEnd: '2030-11-25', dueDate: '2030-12-15',
      newSpend: 400000, computedAmount: 400000, status: 'draft'
    }).returning();
    const res1 = await request(app).post(`/api/v1/cards/statements/${stmtWithSalary.id}/confirm`).set('Authorization', auth).send({});
    expect(res1.status).toBe(200);
    expect(res1.body.data.recommendedDate).toBe('2030-11-30');

    // Window with no salary credit falls back to dueDate
    const [stmtNoSalary] = await db.insert(s.cardStatements).values({
      userId, accountId: card.id, cycleStart: '2030-12-01', cycleEnd: '2030-12-05', dueDate: '2030-12-20',
      newSpend: 100000, computedAmount: 100000, status: 'draft'
    }).returning();
    const res2 = await request(app).post(`/api/v1/cards/statements/${stmtNoSalary.id}/confirm`).set('Authorization', auth).send({});
    expect(res2.status).toBe(200);
    expect(res2.body.data.recommendedDate).toBe('2030-12-20');
  });

  it('on Nov 30 boundary, Nov summary uses simulated ending balance (not live ledger with Dec salary)', async () => {
    vi.setSystemTime(new Date('2030-11-30T06:00:00Z'));
    const { auth, salaryAcc } = await setupUser(100000);

    // Credit Dec salary (600000) on Nov 30: ledger becomes 100000+500000+600000 = 1200000
    const credit = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 600000, date: '2030-11-30' });
    expect(credit.status).toBe(200);

    const novSummary = await request(app).get('/api/v1/periods/2030/11/summary').set('Authorization', auth);
    const decSummary = await request(app).get('/api/v1/periods/2030/12/summary').set('Authorization', auth);
    expect(novSummary.status).toBe(200);
    expect(decSummary.status).toBe(200);

    const novSalaryBal = novSummary.body.data.accounts.find((a) => a.id === salaryAcc.id)?.balance;
    const decSalaryBal = decSummary.body.data.accounts.find((a) => a.id === salaryAcc.id)?.balance;
    // Nov ended Nov 29 before Dec salary (600000), while Dec has Nov's carryover + Dec salary (1200000)
    expect(novSalaryBal).toBe(600000);
    expect(decSalaryBal).toBe(1200000);
  });

  it('returns cycle-specific card paidInCycle, person-funds carryForward vs in-cycle lent, and cycle netWorth', async () => {
    vi.setSystemTime(new Date('2030-11-30T06:00:00Z'));
    const { auth, salaryAcc, nov } = await setupUser(100000);

    const card = (await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Cycle Card', type: 'credit_card', creditLimit: 5000000, statementDay: 1, dueDay: 21,
      payFromAccountId: salaryAcc.id, currentOutstanding: 500000
    })).body.data;

    // Carry-forward lent from Nov (40000) and held from Nov (20000)
    await request(app).post('/api/v1/person-funds').set('Authorization', auth).send({
      personName: 'Ravi', direction: 'lent', amount: 40000, date: '2030-11-15', accountId: salaryAcc.id
    });
    await request(app).post('/api/v1/person-funds').set('Authorization', auth).send({
      personName: 'Meera', direction: 'held', amount: 20000, date: '2030-11-16', accountId: salaryAcc.id
    });

    // Start Dec cycle on Nov 30
    await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 600000, date: '2030-11-30' });

    // Pay 200000 toward card bill in Dec cycle, and lend 15000 to Sam in Dec cycle
    await request(app).post('/api/v1/transfers').set('Authorization', auth).send({
      sourceAccountId: salaryAcc.id, destinationAccountId: card.id, amount: 200000, date: '2030-11-30', note: 'Bill pay'
    });
    await request(app).post('/api/v1/person-funds').set('Authorization', auth).send({
      personName: 'Sam', direction: 'lent', amount: 15000, date: '2030-11-30', accountId: salaryAcc.id
    });

    const pfDec = await request(app).get('/api/v1/person-funds?year=2030&month=12').set('Authorization', auth);
    expect(pfDec.status).toBe(200);
    expect(pfDec.body.data.totals).toMatchObject({
      carryForwardLent: 40000,
      carryForwardHeld: 20000,
      lentInCycle: 15000,
      lent: 55000,
      held: 20000
    });
    const ravi = pfDec.body.data.funds.find((f) => f.personName === 'Ravi');
    const sam = pfDec.body.data.funds.find((f) => f.personName === 'Sam');
    expect(ravi.carryForward).toBe(40000);
    expect(ravi.inCycleOut).toBe(0);
    expect(sam.carryForward).toBe(0);
    expect(sam.inCycleOut).toBe(15000);

    const decDetail = await request(app).get('/api/v1/periods/2030/12').set('Authorization', auth);
    expect(decDetail.body.data.simulation.cards[0].paidInCycle).toBe(200000);

    const novSummary = await request(app).get('/api/v1/periods/2030/11/summary').set('Authorization', auth);
    expect(novSummary.status).toBe(200);
    expect(novSummary.body.data.netWorth).toMatchObject({ lent: 40000, held: 20000 });
    expect(nov.id).toBeTruthy();
  });

  it('scopes bank accounts, wallets, credit cards, and person funds to cycles on or after their creation', async () => {
    vi.setSystemTime(new Date('2030-11-15T06:00:00Z'));
    const { auth, salaryAcc: bank, nov } = await setupUser(100000);
    await request(app).post('/api/v1/periods').set('Authorization', auth).send({
      year: 2030,
      month: 10,
      startDate: '2030-10-01',
      endDate: '2030-10-31',
      openingBalance: 100000,
      incomeAmount: 0
    });
    expect(nov.id).toBeTruthy();

    // Create Nov-only bank, wallet, credit card, and person fund
    await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Nov Bank',
      type: 'bank',
      openingBalance: 50000,
      openingBalanceDate: '2030-11-05'
    });
    await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Nov Wallet',
      type: 'wallet',
      openingBalance: 10000,
      openingBalanceDate: '2030-11-05'
    });
    await request(app).post('/api/v1/accounts').set('Authorization', auth).send({
      name: 'Nov Card',
      type: 'credit_card',
      creditLimit: 500000,
      openingBalance: 0,
      openingBalanceDate: '2030-11-05',
      statementDay: 15,
      dueDay: 25
    });
    await request(app).post('/api/v1/person-funds').set('Authorization', auth).send({
      personName: 'Nov Person',
      direction: 'lent',
      amount: 12000,
      date: '2030-11-10',
      accountId: bank.id
    });

    const octDetail = await request(app).get('/api/v1/periods/2030/10').set('Authorization', auth);
    expect(octDetail.body.data.bankAccounts.some((a) => a.name === 'Nov Bank')).toBe(false);
    expect(octDetail.body.data.wallets).toHaveLength(0);
    expect(octDetail.body.data.creditCards).toHaveLength(0);

    const octCards = await request(app).get('/api/v1/cards?year=2030&month=10').set('Authorization', auth);
    expect(octCards.body.data).toHaveLength(0);

    const octFunds = await request(app).get('/api/v1/person-funds?year=2030&month=10').set('Authorization', auth);
    expect(octFunds.body.data.funds).toHaveLength(0);

    const novDetail = await request(app).get('/api/v1/periods/2030/11').set('Authorization', auth);
    expect(novDetail.body.data.bankAccounts.map((a) => a.name)).toContain('Nov Bank');
    expect(novDetail.body.data.wallets.map((a) => a.name)).toContain('Nov Wallet');
    expect(novDetail.body.data.creditCards.map((c) => c.name)).toContain('Nov Card');

    const novCards = await request(app).get('/api/v1/cards?year=2030&month=11').set('Authorization', auth);
    expect(novCards.body.data.map((c) => c.name)).toContain('Nov Card');

    const novFunds = await request(app).get('/api/v1/person-funds?year=2030&month=11').set('Authorization', auth);
    expect(novFunds.body.data.funds.map((f) => f.personName)).toContain('Nov Person');
  });
});
