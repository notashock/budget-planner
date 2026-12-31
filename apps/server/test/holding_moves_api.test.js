import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { inArray } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized, syncHoldingMovesSchema } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { todayIso } from '../src/utils/clock.js';

// An investment or asset from the day it is bought to the day it is sold (ADR 0101)
describe('/api/v1/wealth/moves', () => {
  let app;
  let who;
  const users = [];
  const START = 10000000;
  const fund = { kind: 'investment', type: 'mutual_fund', name: 'Index fund' };

  const signUp = async () => {
    const reg = await request(app).post('/api/auth/register').send({ email: `moves_${users.length}_${Date.now()}@example.com`, password: 'Password123!' });
    users.push(reg.body.data.user.id);
    const auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const call = async (method, path, body) => {
      const res = await request(app)[method](`/api/v1${path}`).set(auth).send(body);
      return { status: res.status, data: res.body.data, message: res.body.error?.message };
    };
    const acc = await call('post', '/accounts', { name: 'Main', type: 'bank', openingBalance: START, isPrimary: true });
    const accountId = acc.data.id;
    return {
      call, accountId,
      move: (body) => call('post', '/wealth/moves', { accountId, date: todayIso(), ...body }),
      page: async () => (await call('get', '/wealth')).data,
      entries: async () => (await call('get', '/transactions')).data,
      spend: async (body) => (await call('post', '/transactions', { accountId, date: todayIso(), status: 'successful', ...body })).data
    };
  };
  const done = (res) => { expect(res.status, JSON.stringify(res)).toBeLessThan(300); return res.data; };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    await syncHoldingMovesSchema(); // safe to run again
    app = createApp();
  });
  beforeEach(async () => { who = await signUp(); });
  afterAll(async () => { await db.delete(s.users).where(inArray(s.users.id, users)); });

  it('follows an investment from buying to the last sale', async () => {
    const bought = done(await who.move({ action: 'buy', amount: 1000000, holding: fund, note: 'First' }));
    const [{ id }] = bought.holdings;
    expect(bought.holdings[0]).toMatchObject({ ...fund, value: 1000000, putIn: 1000000, gotBack: 0, gain: 0 });
    expect(bought.sheet).toMatchObject({ investments: 1000000, loggedInvestments: 0, inAccounts: START - 1000000, netWorth: START });

    // It grew by 20%, and more went in
    done(await who.call('patch', `/wealth/holdings/${id}`, { value: 1200000 }));
    const more = done(await who.move({ action: 'buy', amount: 800000, holdingId: id }));
    expect(more.holdings[0]).toMatchObject({ value: 2000000, putIn: 1800000, gain: 200000 });

    // Half is sold: half of the cost comes back, the rest of the money is gain
    const half = done(await who.move({ action: 'sell', amount: 1000000, holdingId: id }));
    expect(half.holdings[0]).toMatchObject({ value: 1000000, putIn: 1800000, inIt: 900000, gotBack: 1000000, gain: 200000 });
    expect(half.holdings[0].moves[0]).toMatchObject({ action: 'sell', amount: 1000000, gain: 100000, closes: false });
    expect(half.sheet).toMatchObject({ investments: 1000000, inAccounts: START - 800000, netWorth: START + 200000 });

    const paid = done(await who.move({ action: 'payout', amount: 50000, holdingId: id }));
    expect(paid.holdings[0]).toMatchObject({ value: 1000000, paid: 50000, gain: 250000 });

    const sold = done(await who.move({ action: 'sell', amount: 1100000, holdingId: id, closes: true }));
    expect(sold.holdings).toEqual([]);
    expect(sold.pastHoldings[0]).toMatchObject({ value: 0, inIt: 0, putIn: 1800000, gotBack: 2100000, paid: 50000, gain: 350000, isClosed: true });
    expect(sold.sheet).toMatchObject({ investments: 0, inAccounts: START + 350000, netWorth: START + 350000 });
    expect((await who.move({ action: 'buy', amount: 100, holdingId: id })).status).toBe(400);

    // Only the gain and the payout are income, and nothing is spending
    const [y, m] = todayIso().split('-').map(Number);
    const { months } = (await who.call('get', '/reports/breakdown')).data;
    expect(months.find((x) => x.year === y && x.month === m)).toMatchObject({ income: 350000, spent: 0, invested: 0, endBalance: START + 350000 });

    // Deleting the sale opens it again, both of its rows at once
    const { ids } = sold.pastHoldings[0].moves.find((x) => x.closes);
    expect(ids).toHaveLength(2);
    done(await who.call('delete', `/transactions/${ids[0]}`));
    expect((await who.page()).holdings[0]).toMatchObject({ value: 1000000, isClosed: false });
    expect((await who.entries()).filter((e) => ids.includes(e.id))).toEqual([]);
  });

  it('keeps a loss out of income', async () => {
    const { holdings: [{ id }] } = done(await who.move({ action: 'buy', amount: 1000000, holding: { kind: 'investment', type: 'stocks', name: 'Shares' } }));
    const sold = done(await who.move({ action: 'sell', amount: 700000, holdingId: id, closes: true }));
    expect(sold.pastHoldings[0]).toMatchObject({ gain: -300000, value: 0 });
    expect(sold.sheet).toMatchObject({ investments: 0, loggedInvestments: 0, netWorth: START - 300000 });
    expect((await who.entries()).filter((e) => e.isIncome)).toEqual([]);
    // Deleted, its entries don't come back as an investment
    done(await who.call('delete', `/wealth/holdings/${id}`));
    expect((await who.page()).sheet.investments).toBe(0);
  });

  it('buys an asset without calling it spending, and drops one that was only that entry', async () => {
    const { holdings: [car], sheet } = done(await who.move({ action: 'buy', amount: 3000000, holding: { kind: 'asset', type: 'vehicle', name: 'Car' } }));
    expect(sheet).toMatchObject({ assets: 3000000, netWorth: START });
    const { months } = (await who.call('get', '/reports/breakdown')).data;
    expect(months[months.length - 1]).toMatchObject({ spent: 0, invested: 3000000 });
    done(await who.call('delete', `/transactions/${car.moves[0].id}`));
    expect((await who.page()).holdings).toEqual([]);
  });

  it('changes a move and works its figures out again', async () => {
    const { holdings: [{ id, moves: [buy] }] } = done(await who.move({ action: 'buy', amount: 1000000, holding: fund }));
    const edit = (entryId, body) => who.call('patch', `/wealth/moves/${entryId}`, { accountId: who.accountId, date: todayIso(), ...body });
    expect(done(await edit(buy.id, { action: 'buy', amount: 1500000, note: 'Fixed' })).holdings[0]).toMatchObject({ value: 1500000, putIn: 1500000, moves: [{ note: 'Fixed' }] });

    done(await who.call('patch', `/wealth/holdings/${id}`, { value: 3000000 }));
    const part = done(await who.move({ action: 'sell', amount: 1000000, holdingId: id }));
    const sale = part.holdings[0].moves.find((x) => x.action === 'sell');
    expect(sale).toMatchObject({ gain: 500000 });
    const changed = done(await edit(sale.id, { action: 'sell', amount: 2000000 }));
    expect(changed.holdings[0]).toMatchObject({ value: 1000000, inIt: 500000, gain: 1500000 });
    const again = changed.holdings[0].moves.find((x) => x.action === 'sell');
    const closed = done(await edit(again.ids[1], { action: 'sell', amount: 3000000, closes: true }));
    expect(closed.pastHoldings[0]).toMatchObject({ gotBack: 3000000, gain: 1500000 });
    const reopened = done(await edit(closed.pastHoldings[0].moves[0].id, { action: 'sell', amount: 1000000 }));
    expect(reopened.holdings[0]).toMatchObject({ value: 2000000, isClosed: false });
    expect((await edit(buy.id, { action: 'payout', amount: 1 })).status).toBe(400);
  });

  it('guards the entries where they are edited like any other', async () => {
    const { holdings: [{ id, moves: [buy] }] } = done(await who.move({ action: 'buy', amount: 1000000, holding: fund }));
    done(await who.call('patch', `/transactions/${buy.id}`, { amount: 900000, category: 'Food' }));
    expect((await who.page()).holdings[0]).toMatchObject({ value: 900000, putIn: 900000 });
    expect((await who.entries())[0]).toMatchObject({ category: 'Investment', holdingId: id, holdingRole: 'buy' });
    for (const body of [{ amount: -900000 }, { isIncome: true }, { status: 'planned' }]) {
      expect((await who.call('patch', `/transactions/${buy.id}`, body)).status, JSON.stringify(body)).toBe(400);
    }
    const { holdings: [{ moves: [sale] }] } = done(await who.move({ action: 'sell', amount: 300000, holdingId: id }));
    expect((await who.call('patch', `/transactions/${sale.id}`, { amount: -100 })).status).toBe(400);
    done(await who.call('patch', `/transactions/${sale.id}`, { amount: -300000, note: 'For the trip' }));
    expect((await who.call('post', '/transactions', { name: 'Refund', amount: -100, accountId: who.accountId, date: todayIso(), refundTargetTransactionId: buy.id })).status).toBe(400);
    expect((await who.call('post', `/transactions/${buy.id}/reclassify`, { personName: 'Ravi', direction: 'lent' })).status).toBe(400);
  });

  it('puts what was logged before into an investment', async () => {
    const sip = await who.spend({ name: 'SIP', amount: 500000, category: 'Investment' });
    const back = await who.spend({ name: 'SIP returned', amount: -100000, category: 'Investment', refundTargetTransactionId: sip.id });
    expect(back.id).toBeTruthy();
    expect((await who.page()).sheet.loggedInvestments).toBe(400000);

    const typed = done(await who.call('post', '/wealth/holdings', { ...fund, value: 450000, includesLogged: true }));
    expect(typed.sheet).toMatchObject({ loggedInvestments: 0, investments: 450000 });
    expect(typed.holdings[0]).toMatchObject({ includesLogged: true, putIn: 500000, inIt: 400000, gotBack: 100000, gain: 50000 });

    // One entry on its own: a new holding is worth what was paid
    const gold = await who.spend({ name: 'Gold coin', amount: 200000, category: 'Shopping' });
    const linked = done(await who.call('patch', `/wealth/moves/${gold.id}`, {
      action: 'buy', amount: 200000, date: todayIso(), accountId: who.accountId, holding: { kind: 'investment', type: 'gold', name: 'Gold' }
    }));
    expect(linked.holdings[1]).toMatchObject({ name: 'Gold', value: 200000, putIn: 200000 });
    expect((await who.entries()).find((e) => e.id === gold.id)).toMatchObject({ name: 'Gold coin', category: 'Investment' });

    // Into the fund, whose value was typed today, it counts as paid but not as new value
    const old = await who.spend({ name: 'SIP again', amount: 300000, category: 'Investment' });
    const same = done(await who.call('patch', `/wealth/moves/${old.id}`, { action: 'buy', amount: 300000, date: todayIso(), accountId: who.accountId, holdingId: typed.holdings[0].id }));
    expect(same.holdings[0]).toMatchObject({ value: 450000, putIn: 800000 });
  });

  it('takes the cost of something owned before', async () => {
    const added = done(await who.call('post', '/wealth/holdings', { kind: 'asset', type: 'property', name: 'Flat', value: 5000000 }));
    const [{ id }] = added.holdings;
    expect(added.holdings[0]).toMatchObject({ putIn: null, gain: null });
    // Without a cost there is no gain to tell, so nothing becomes income
    const sold = done(await who.move({ action: 'sell', amount: 1000000, holdingId: id }));
    expect(sold.holdings[0]).toMatchObject({ value: 4000000, gain: null, moves: [{ gain: 0 }] });
    const known = done(await who.call('patch', `/wealth/holdings/${id}`, { value: 4000000, putIn: 3000000 }));
    expect(known.holdings[0]).toMatchObject({ putIn: 3000000, gain: 2000000 });
  });

  it('refuses what makes no sense, and anyone else', async () => {
    const { holdings: [{ id, moves: [buy] }] } = done(await who.move({ action: 'buy', amount: 1000, holding: fund }));
    const bad = [
      { action: 'gift' }, { amount: 0 }, { amount: -5 }, { amount: 'x' }, { accountId: null }, { holding: { kind: 'loan', type: 'home', name: 'x' } },
      { holding: { ...fund, name: '' } }, { action: 'sell' }, { date: '2099-01-01' }
    ];
    for (const change of bad) expect((await who.move({ action: 'buy', amount: 1000, holding: fund, ...change })).status, JSON.stringify(change)).toBe(400);
    // Nothing was left behind by those
    expect((await who.page()).holdings).toHaveLength(1);
    const other = await signUp();
    expect((await other.move({ action: 'sell', amount: 100, holdingId: id })).status).toBe(404);
    expect((await other.call('patch', `/wealth/moves/${buy.id}`, { action: 'buy', amount: 100, date: todayIso(), accountId: other.accountId })).status).toBe(404);
    expect((await other.move({ action: 'buy', amount: 100, holding: fund, accountId: who.accountId })).status).toBe(400);
  });

  it('lists the income sources in use, for the income form', async () => {
    const earn = (name, category, over = {}) => who.spend({ name, category, amount: 1000, isIncome: true, ...over });
    await earn('Logo work', 'Freelance');
    await earn('Pay', 'Salary', { origin: 'salary' });
    await earn('Something', 'Other');
    const { holdings: [{ id }] } = done(await who.move({ action: 'buy', amount: 1000, holding: fund }));
    done(await who.move({ action: 'payout', amount: 100, holdingId: id }));
    const { entries, incomes } = (await who.call('get', '/categories/entries')).data;
    expect(incomes).toEqual([{ name: 'Logo work', category: 'Freelance', at: todayIso() }]);
    expect(entries).toEqual([]);
  });
});
