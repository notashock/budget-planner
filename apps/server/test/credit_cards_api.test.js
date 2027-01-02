import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { LedgerService } from '../src/domain/ledgerService.js';
import { dueDateFor, nextStatementOnOrAfter, dateOn, addDays } from '../src/domain/cardService.js';

// Credit cards (ADR 0070): swipes are spending but move no cash; bills are
// generated on the user's day, confirmed by the user, and paid by a transfer.
describe('Credit card dates', () => {
  it('clamps the bill day to short months', () => {
    expect(dateOn(2027, 2, 31)).toBe('2027-02-28');
    expect(nextStatementOnOrAfter('2027-02-01', 31)).toBe('2027-02-28');
    expect(nextStatementOnOrAfter('2027-03-01', 31)).toBe('2027-03-31');
  });

  it('puts the due date in the next month when the due day comes before the bill day', () => {
    expect(dueDateFor('2026-11-20', 8)).toBe('2026-12-08');
    expect(dueDateFor('2026-11-05', 25)).toBe('2026-11-25');
    expect(dueDateFor('2026-12-20', 8)).toBe('2027-01-08');
  });
});

describe('Credit cards API', () => {
  let app;
  let auth;
  let userId;
  let bankId;
  let cardId;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const start = addDays(today, -45);
  const billDate = addDays(today, -5);
  const statementDay = Number(billDate.split('-')[2]);
  // The bill must fall due after today: a bill due today or overdue is projected as paid today,
  // which these tests don't expect. A fixed day 28 broke them from the 28th to month end.
  const inThreeDays = Number(addDays(today, 3).split('-')[2]);
  const dueDay = inThreeDays > 28 ? 1 : inThreeDays; // capping at 28 made it due today on the 28th

  const sim = async () => {
    const res = await request(app).get(`/api/v1/periods/${year}/${month}`).set(auth);
    expect(res.status).toBe(200);
    return res.body.data.simulation;
  };
  const balanceOf = async (id) => (await db.query.accounts.findFirst({ where: eq(s.accounts.id, id) })).currentBalance;
  const getCard = async () => {
    const res = await request(app).get(`/api/v1/cards/${cardId}`).set(auth);
    expect(res.status).toBe(200);
    return res.body.data;
  };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp();
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ email: `cards_${Date.now()}@example.com`, password: 'Password123!' });
    expect(reg.status).toBe(201);
    userId = reg.body.data.user.id;
    auth = { Authorization: `Bearer ${reg.body.data.token}` };

    const bank = await request(app)
      .post('/api/v1/accounts')
      .set(auth)
      .send({ name: 'Main', type: 'bank', openingBalance: 10000000, isPrimary: true });
    expect(bank.status).toBe(201);
    bankId = bank.body.data.id;

    const m = await request(app)
      .post('/api/months')
      .set(auth)
      .send({ year, month, openingBalance: 10000000, incomeAmount: 0, safetyFloor: 100000, salaryAccountId: bankId });
    expect([200, 201]).toContain(m.status);
  });

  afterAll(async () => {
    if (userId) await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it('needs a bill generation day and a due day', async () => {
    const res = await request(app)
      .post('/api/v1/accounts')
      .set(auth)
      .send({ name: 'No days', type: 'credit_card', creditLimit: 100000 });
    expect(res.status).toBe(400);
  });

  it('creates a card with the user’s own bill and due days', async () => {
    const res = await request(app)
      .post('/api/v1/accounts')
      .set(auth)
      .send({
        name: 'Visa', type: 'credit_card', creditLimit: 5000000,
        statementDay, dueDay, payFromAccountId: bankId, currentOutstanding: 0, openingBalanceDate: start
      });
    expect(res.status).toBe(201);
    cardId = res.body.data.id;
    expect(res.body.data.type).toBe('credit_card');
    expect(res.body.data.isPrimary).toBe(false);
    expect(res.body.data.statementDay).toBe(statementDay);
  });

  it('a swipe adds to what is owed on the card, not to the bank', async () => {
    const res = await request(app)
      .post('/api/v1/transactions')
      .set(auth)
      .send({ name: 'Groceries', amount: 200000, origin: 'spot', date: addDays(start, 2), accountId: cardId, category: 'Food' });
    expect(res.status).toBe(201);
    expect(await balanceOf(cardId)).toBe(-200000);
    expect(await balanceOf(bankId)).toBe(10000000);
  });

  let statementId;
  it('generates a draft bill on the bill day, rolling missed cycles in', async () => {
    const card = await getCard();
    expect(card.outstanding).toBe(200000);
    const latest = card.statements[0];
    expect(latest.cycleEnd).toBe(billDate);
    expect(latest.status).toBe('draft');
    expect(latest.computedAmount).toBe(200000);
    expect(latest.dueDate).toBe(dueDateFor(billDate, dueDay));
    expect(card.statements.slice(1).every((st) => st.status === 'carried')).toBe(true);
    expect(card.openBill.remaining).toBe(200000);
    statementId = latest.id;

    // Idempotent: asking again creates nothing new
    const again = await getCard();
    expect(again.statements).toHaveLength(card.statements.length);
  });

  it('confirming a higher bank amount logs the difference as card charges', async () => {
    const res = await request(app)
      .post(`/api/v1/cards/statements/${statementId}/confirm`)
      .set(auth)
      .send({ statementAmount: 210000, minimumDue: 20000, logChargesDifference: true });
    expect(res.status).toBe(200);
    expect(res.body.data.statement.status).toBe('open');
    expect(res.body.data.adjustment.amount).toBe(10000);
    expect(res.body.data.adjustment.category).toBe('Card charges');
    expect(await balanceOf(cardId)).toBe(-210000);
    expect(res.body.data.card.openBill.remaining).toBe(210000);
  });

  it('a swipe this month lowers neither Safe-to-Spend nor the bank balance', async () => {
    const before = await sim();
    const res = await request(app)
      .post(`/api/months/${year}/${month}/transactions`)
      .set(auth)
      .send({ name: 'Dinner', note: 'Dinner', amount: 50000, origin: 'spot', date: today, accountId: cardId, category: 'Food' });
    expect(res.status).toBe(201);
    const after = await sim();
    expect(after.todayBalance).toBe(before.todayBalance);
    expect(after.totalExpenses).toBe(before.totalExpenses + 50000);
    // The confirmed 210000 bill is owed on cards; the swipe is not billed yet
    expect(after.cardReserve).toBe(210000);
    expect(after.cardUnbilled).toBe(50000);
    expect(after.unbilledCards.amount).toBe(50000);
    expect(after.safeVelocity.freeSurplus).toBe(before.safeVelocity.freeSurplus);
    const card = after.cards.find((c) => c.id === cardId);
    expect(card.outstanding).toBe(260000);
    expect(card.payability).toBeTruthy();
    expect(typeof card.payability.score).toBe('number');
    expect(card.payability.statement).toMatch(/^(Bill|Next bill) ₹/);
    expect(card.payability.bills[0]).toMatchObject({ kind: 'billed', amount: 210000 });
    const { balance, income, expenses, everyday, otherCards, savings, free } = card.payability.money;
    expect(balance + income - expenses - everyday - otherCards - savings).toBe(free);
    expect(after.cardPayability).toBeTruthy();
    // Net worth counts the 210000 bill, not the swipe, the same on Accounts and in Details
    const { netWorth } = (await request(app).get(`/api/v1/periods/${year}/${month}/summary`).set(auth)).body.data;
    expect(netWorth).toMatchObject({ cardsOwed: 210000, total: netWorth.cash - 210000 });
    const { months } = (await request(app).get('/api/v1/reports/breakdown').set(auth)).body.data;
    expect(months[months.length - 1].endBalance).toBe(netWorth.total);
    expect(res.body.data).toBeTruthy();
    const detail = await request(app).get(`/api/v1/periods/${year}/${month}`).set(auth);
    expect(detail.body.data.creditCards.map((c) => c.id)).toContain(cardId);
  });

  it('never takes salary into a card', async () => {
    const res = await request(app)
      .put(`/api/months/${year}/${month}`)
      .set(auth)
      .send({ salaryAccountId: cardId });
    expect(res.status).toBe(400);
  });

  it('refuses to pay a bill from the card itself', async () => {
    const res = await request(app)
      .post(`/api/v1/cards/statements/${statementId}/pay`)
      .set(auth)
      .send({ fromAccountId: cardId });
    expect(res.status).toBe(400);
  });

  it('refuses a payment larger than what the card owes', async () => {
    const before = await balanceOf(bankId);
    const res = await request(app)
      .post(`/api/v1/cards/statements/${statementId}/pay`)
      .set(auth)
      .send({ amount: 210000 + 50000 + 1, date: today });
    expect(res.status).toBe(400);
    expect(await balanceOf(bankId)).toBe(before);
  });

  it('paying the bill moves cash once and is never a second expense', async () => {
    const before = await sim();
    const res = await request(app)
      .post(`/api/v1/cards/statements/${statementId}/pay`)
      .set(auth)
      .send({ date: today });
    expect(res.status).toBe(201);
    expect(await balanceOf(bankId)).toBe(10000000 - 210000);
    expect(await balanceOf(cardId)).toBe(-50000);
    const paid = res.body.data.card.statements.find((st) => st.id === statementId);
    expect(paid.state).toBe('paid');
    expect(res.body.data.card.openBill).toBeNull();

    const after = await sim();
    expect(after.todayBalance).toBe(before.todayBalance - 210000);
    expect(after.totalExpenses).toBe(before.totalExpenses);
    expect(after.cardReserve).toBe(0);
    expect(after.cardUnbilled).toBe(50000);
    // Cash and what is owed both fell by the bill: Safe-to-Spend is unchanged
    expect(after.safeVelocity.freeSurplus).toBe(before.safeVelocity.freeSurplus);
  });

  it('the month review counts the swipe once and leaves the bill payment out', async () => {
    const res = await request(app).get(`/api/months/${year}/${month}/month-end-review`).set(auth);
    expect(res.status).toBe(200);
    const review = res.body.data;
    const card = review.cardSpend.find((c) => c.accountId === cardId);
    expect(card.total).toBeGreaterThanOrEqual(50000);
    expect(review.directExpenses).toBeLessThan(210000);
  });

  it('keeps the ledger recompute in step for cards', async () => {
    const live = await balanceOf(cardId);
    await LedgerService.recomputeAccountBalance(cardId);
    expect(await balanceOf(cardId)).toBe(live);
  });

  it('reads later plans and the past pace, without the swipes, for the money on the due date', async () => {
    const before = (await sim()).cards.find((c) => c.id === cardId).payability.money;
    const [past] = await db.insert(s.months).values({ userId, year: year - 1, month, openingBalance: 0 }).returning();
    const row = (extra) => ({ userId, name: 'Row', origin: 'spot', status: 'successful', ...extra });
    const days = new Date(year - 1, month, 0).getDate();
    await db.insert(s.transactions).values([
      row({ monthId: past.id, date: `${year - 1}-${pad(month)}-05`, amount: days * 10000, accountId: bankId }),
      row({ monthId: past.id, date: `${year - 1}-${pad(month)}-05`, amount: days * 70000, accountId: cardId }),
      row({ origin: 'planned', status: 'scheduled', date: before.date, amount: 30000, accountId: bankId })
    ]);
    const after = (await sim()).cards.find((c) => c.id === cardId).payability.money;
    const monthDays = new Date(year, month, 0).getDate();
    expect(after.everydayRate).toBe(Math.round((1 - now.getDate() / monthDays) * 10000));
    // Due after this month: what the past one had spent by the same day, or the plan if that is more.
    // Due inside this month, a plan without a month is not ahead of it
    const isNextMonth = before.date > `${year}-${pad(month)}-${pad(monthDays)}`;
    const [dueYear, dueMonth, dueDay] = before.date.split('-').map(Number);
    const cycles = (dueYear - year) * 12 + dueMonth - month - 1 + (dueDay >= 5 ? 1 : 0);
    expect(after.expenses).toBe(before.expenses + (isNextMonth ? Math.max(30000, cycles * days * 10000) : 0));
  });
});
