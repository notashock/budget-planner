import { describe, it, expect } from 'vitest';
import { buildBreakdown, getChange, listEntries } from '../src/index.js';

const e = (date, amount, over = {}) => ({ date, amount, origin: 'spot', category: 'Food', isIncome: false, accountId: 'a', ...over });
const pay = (date, amount, over = {}) => e(date, amount, { isIncome: true, origin: 'salary', category: 'Salary', ...over });
const month = (b, key) => b.months.find((m) => m.key === key);

describe('getChange', () => {
  it('gives no percentage from zero or below', () => {
    expect(getChange(150, 100)).toEqual({ previous: 100, diff: 50, pct: 50 });
    expect(getChange(50, 0).pct).toBeNull();
    expect(getChange(50, -100)).toEqual({ previous: -100, diff: 150, pct: null });
  });
});

describe('buildBreakdown', () => {
  it('carries what the month review held: entry counts, monthly bills and a suggestion for next month', () => {
    const periods = [
      { id: 'nov', year: 2026, month: 11, startDate: '2026-10-30', endDate: '2026-11-29' },
      { id: 'dec', year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-30' }
    ];
    const bill = (name, date, over) => ({ name, date, amount: 900, isFixed: true, ...over });
    const b = buildBreakdown({
      today: '2026-12-10', periods,
      entries: [
        e('2026-10-30', 60000, { count: 3 }), e('2026-11-02', 30000), e('2026-11-05', 90000, { category: 'Rent', isBill: true }),
        e('2026-12-01', 100)
      ],
      repeating: [
        bill('Phone', '2026-11-20', { monthId: 'nov', isFixed: false }),
        bill('Rent', '2026-11-05', { monthId: 'nov' }),
        // Kept with the month it was planned for, whatever its date
        bill('Late', '2026-11-29', { monthId: 'dec' }),
        bill('No month', '2026-12-02')
      ]
    });
    const nov = month(b, '2026-11'), dec = month(b, '2026-12');
    expect(nov.categories.map((c) => [c.name, c.count])).toEqual([['Food', 4], ['Rent', 1]]);
    expect(b.years[0].categories[0]).toMatchObject({ name: 'Food', count: 5 });
    expect(nov.repeating.map((r) => [r.name, r.isFixed])).toEqual([['Rent', true], ['Phone', false]]);
    expect(dec.repeating.map((r) => r.name)).toEqual(['Late', 'No month']);
    // 900 rupees of everyday spending and a tenth more, in steps of 50
    expect(nov.suggestedEveryday).toBe(100000);
    // Not before the month is over
    expect(dec.suggestedEveryday).toBeNull();
  });

  it("splits an account's transfers from its income and spending", () => {
    const b = buildBreakdown({
      today: '2026-12-10', accountId: 'a',
      entries: [pay('2026-12-01', 1000), e('2026-12-02', 200),
        e('2026-12-03', 300, { origin: 'transfer', destinationAccountId: 'b' }), e('2026-12-04', 50, { accountId: 'b', origin: 'transfer', destinationAccountId: 'a' })]
    });
    expect(month(b, '2026-12')).toMatchObject({ moneyIn: 1050, transferIn: 50, moneyOut: 500, transferOut: 300 });
  });

  it('has nothing to show without entries', () => {
    expect(buildBreakdown({ entries: [], today: '2026-12-10' })).toMatchObject({ months: [], years: [], recent: null, trackedSince: null });
  });

  it('compares a running month with the same days of the one before', () => {
    const b = buildBreakdown({
      today: '2026-12-10',
      entries: [pay('2026-11-01', 1000), e('2026-11-05', 200), e('2026-11-20', 500), pay('2026-12-01', 1100), e('2026-12-05', 100)]
    });
    const dec = month(b, '2026-12');
    expect(dec).toMatchObject({ isRunning: true, elapsedDays: 10, income: 1100, spent: 100, saved: 1000, savingsRate: 91 });
    expect(dec.comparison).toMatchObject({ start: '2026-11-01', end: '2026-11-10', isSameDays: true });
    expect(dec.comparison.spent).toEqual({ previous: 200, diff: -100, pct: -50 });
    // The whole earlier month is there for the day-by-day line
    expect(dec.comparison.spentByDay).toHaveLength(30);
    expect(dec.comparison.spentByDay[19]).toBe(500);
  });

  it('compares a finished month with the whole one before', () => {
    const b = buildBreakdown({ today: '2026-12-10', entries: [e('2026-10-01', 100), e('2026-10-31', 100), e('2026-11-05', 300), e('2026-12-01', 1)] });
    expect(month(b, '2026-11').comparison).toMatchObject({ isSameDays: false, spent: { previous: 200, diff: 100, pct: 50 } });
  });

  it('does not compare with a month that was only partly recorded', () => {
    const b = buildBreakdown({ today: '2026-12-10', entries: [e('2026-11-20', 100), e('2026-12-01', 1)] });
    expect(month(b, '2026-11').isPartial).toBe(true);
    expect(month(b, '2026-12').comparison).toBeNull();
    expect(month(b, '2026-12').categories[0].previous).toBeNull();
  });

  it('follows salary cycles and the month an entry was logged into', () => {
    const periods = [
      { id: 'nov', year: 2026, month: 11, startDate: '2026-10-30', endDate: '2026-11-29' },
      { id: 'dec', year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-30' }
    ];
    const b = buildBreakdown({
      today: '2026-12-05', periods,
      entries: [
        e('2026-10-30', 10, { monthId: 'nov' }),
        // Spent on salary day before the salary: still the old cycle's
        e('2026-11-30', 40, { monthId: 'nov' }),
        pay('2026-11-30', 500, { monthId: 'dec' }),
        e('2026-12-01', 5)
      ]
    });
    expect(month(b, '2026-11')).toMatchObject({ spent: 50, start: '2026-10-30' });
    expect(month(b, '2026-12')).toMatchObject({ income: 500, spent: 5, elapsedDays: 6 });
  });

  it('walks net worth back from today, leaving out transfers and held money', () => {
    const b = buildBreakdown({
      today: '2026-12-10', balanceNow: 5000,
      entries: [
        e('2026-11-02', 300), pay('2026-12-01', 1000), e('2026-12-02', 200),
        e('2026-12-03', 700, { origin: 'transfer', destinationAccountId: 'b' }),
        e('2026-12-04', 900, { origin: 'held_in' }),
        e('2026-12-05', 50, { accountId: null })
      ]
    });
    expect(month(b, '2026-12')).toMatchObject({ endBalance: 5000, spent: 250, income: 1000 });
    expect(month(b, '2026-11').endBalance).toBe(4200);
  });

  it('leaves card spending out of net worth until it is billed, in past months too', () => {
    // 300 swiped in November is billed on 5 December; 200 swiped on 8 December is not billed yet
    const b = buildBreakdown({
      today: '2026-12-10', balanceNow: 700,
      unbilledOn: (date) => ({ '2026-11-30': 300, '2026-12-10': 200 })[date],
      entries: [e('2026-11-20', 300, { accountId: 'card' }), e('2026-12-08', 200, { accountId: 'card' })]
    });
    expect(month(b, '2026-12').endBalance).toBe(700);
    expect(month(b, '2026-11').endBalance).toBe(1000);
  });

  it('counts transfers and held money for one account', () => {
    const b = buildBreakdown({
      today: '2026-12-10', balanceNow: 1000, accountId: 'a',
      entries: [
        e('2026-11-02', 1), pay('2026-12-01', 500),
        e('2026-12-03', 200, { origin: 'transfer', destinationAccountId: 'b' }),
        e('2026-12-04', 60, { origin: 'transfer', accountId: 'b', destinationAccountId: 'a' }),
        e('2026-12-05', 40, { origin: 'lent_out' })
      ]
    });
    expect(month(b, '2026-12')).toMatchObject({ moneyIn: 560, moneyOut: 240, spent: 0, income: 500 });
    expect(month(b, '2026-11').endBalance).toBe(680);
  });

  it('splits bills, everyday spending and investing, and takes refunds off', () => {
    const b = buildBreakdown({
      today: '2026-12-10',
      entries: [e('2026-12-01', 1000, { origin: 'planned', category: 'Rent' }), e('2026-12-02', 300), e('2026-12-03', -100), e('2026-12-04', 500, { category: 'Mutual fund' }), pay('2026-12-01', 4000)]
    });
    expect(month(b, '2026-12')).toMatchObject({ spent: 1200, bills: 1000, everyday: 200, invested: 500, saved: 2300, savingsRate: 57, perDay: 20, noSpendDays: 9, biggestDay: { date: '2026-12-02', amount: 300 } });
  });

  it('folds the smallest categories together and keeps ones that stopped', () => {
    const many = Array.from({ length: 10 }, (_, i) => e('2026-12-02', 100 - i, { category: `C${i}` }));
    const b = buildBreakdown({ today: '2026-12-10', entries: [e('2026-11-01', 1000, { category: 'Trip' }), ...many] });
    const { categories } = month(b, '2026-12');
    expect(categories).toHaveLength(8);
    expect(categories[7]).toEqual({ name: 'Everything else', isRest: true, amount: 93 + 92 + 91, count: 3, previous: 1000 });
    expect(categories.reduce((s, c) => s + c.amount, 0)).toBe(month(b, '2026-12').spent);
  });

  it('compares a year with the same days of the last one, only when that was recorded', () => {
    const entries = [];
    for (let i = 0; i < 24; i += 1) {
      const y = 2025 + Math.floor(i / 12);
      const m = String((i % 12) + 1).padStart(2, '0');
      if (`${y}-${m}` > '2026-06') break;
      entries.push(e(`${y}-${m}-01`, 100), e(`${y}-${m}-20`, 10 + i));
    }
    const b = buildBreakdown({ today: '2026-06-15', entries: entries.filter((t) => t.date <= '2026-06-15') });
    const [y25, y26] = b.years;
    expect(y25.comparison).toBeNull();
    // Jan to May in full, then 1 to 15 June
    expect(y26.comparison.spent.previous).toBe(600 + 10 + 11 + 12 + 13 + 14);
    expect(y26).toMatchObject({ isRunning: true, wholeMonths: 5, costliestMonth: '2026-05', bestMonth: '2026-01' });
    expect(y26.months).toHaveLength(6);

    const short = buildBreakdown({ today: '2026-06-15', entries: [e('2025-05-20', 1), e('2026-06-01', 1)] });
    expect(short.years[1].comparison).toBeNull();
  });

  it('does not compare a salary-cycle year that opened before 1 January with days never recorded', () => {
    const periods = [
      { id: 'dec', year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-27' },
      { id: 'jan', year: 2027, month: 1, startDate: '2026-12-28', endDate: '2027-01-27' }
    ];
    const entries = [e('2026-12-10', 100, { monthId: 'dec' }), e('2026-12-29', 50, { monthId: 'jan' })];
    ['2026-12-29', '2027-01-05'].forEach((today) => {
      const { years } = buildBreakdown({ entries, periods, today });
      expect(years.map((y) => [y.key, y.comparison])).toEqual([['2026', null], ['2027', null]]);
    });
  });

  it('adds up today and the last seven days across months', () => {
    const b = buildBreakdown({ today: '2026-12-03', entries: [e('2026-11-10', 5), e('2026-11-24', 30), e('2026-11-28', 20), e('2026-12-03', 7), e('2026-12-01', 900, { isBill: true })] });
    expect(b.recent).toEqual({ today: 7, last7: 27, last7Change: { previous: 30, diff: -3, pct: -10 } });
  });

  it('fills a month without entries, so the next one is compared with nothing spent', () => {
    const b = buildBreakdown({ today: '2026-12-10', entries: [e('2026-10-01', 100), e('2026-12-02', 50)] });
    expect(b.months.map((m) => m.key)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(month(b, '2026-12').comparison.spent).toEqual({ previous: 0, diff: 50, pct: null });
  });
});

describe('savings', () => {
  const entries = [pay('2026-11-01', 1000), e('2026-11-11', 300), pay('2026-12-01', 1000), e('2026-12-05', 300, { accountId: 'card' })];
  const base = { today: '2026-12-10', entries, balanceNow: 5700, unbilledOn: (date) => (date === '2026-12-10' ? 300 : 0) };

  it('are how far net worth moved from the close before', () => {
    const [nov, dec] = buildBreakdown(base).months;
    // The card swipe is not billed yet, so it has not cost anything so far
    expect(dec).toMatchObject({ saved: 1000, savedFrom: { key: '2026-11', balance: 4700 }, endBalance: 5700, savingsRate: 100 });
    expect(dec.comparison.saved).toEqual({ previous: 4700, diff: 1000, pct: 21 });
    expect(nov).toMatchObject({ saved: 700, savedFrom: { key: null, balance: 4000 }, projectedSaved: null });
    const [year] = buildBreakdown(base).years;
    expect(year).toMatchObject({ saved: 1700, savedFrom: { key: null, balance: 4000 } });
    expect(year.months.map((m) => m.saved)).toEqual([700, 1000]);
  });

  it('are projected to the end of the running month', () => {
    const planned = [
      e('2026-12-20', 100, { category: 'Rent' }), e('2026-12-21', 50, { isIncome: true }),
      e('2026-12-22', 999, { origin: 'transfer', destinationAccountId: 'b' }), e('2027-01-05', 999)
    ];
    const dec = (over) => buildBreakdown({ ...base, ...over }).months[1];
    // 600 of everyday spending in 30 days is 20 a day, for the 21 days left
    expect(dec({}).projectedSaved).toBe(1000 - 420);
    expect(dec({ planned }).projectedSaved).toBe(1000 - 420 - 100 + 50);
    expect(dec({ toBeBilledBy: (date) => (date >= '2026-12-28' ? 300 : 0) }).projectedSaved).toBe(1000 - 420 - 300);
  });
});

describe('listEntries', () => {
  const periods = [
    { id: 'nov', year: 2026, month: 11, startDate: '2026-10-30', endDate: '2026-11-29' },
    { id: 'dec', year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-30' }
  ];
  const entries = [
    pay('2026-11-30', 1000, { id: 'pay', monthId: 'dec', name: 'Pay' }),
    e('2026-11-30', 40, { id: 'old', monthId: 'nov', name: 'Before pay' }),
    e('2026-12-05', 300, { id: 'rent', monthId: 'dec', origin: 'planned', category: 'Rent' }),
    e('2026-12-05', -50, { id: 'refund', monthId: null, note: 'Money back' }),
    e('2026-12-05', 200, { id: 'move', monthId: 'dec', origin: 'transfer', category: 'Transfer', destinationAccountId: 'b' }),
    e('2026-12-06', 70, { id: 'plan', monthId: 'dec', status: 'planned' })
  ];
  const list = (over = {}) => listEntries({ entries, periods, today: '2026-12-10', year: 2026, month: 12, ...over });

  it("lists a month's settled entries with what each did to your money", () => {
    expect(list().map((t) => [t.id, t.date, t.name, t.amount, t.isMove])).toEqual([
      ['pay', '2026-11-30', 'Pay', 1000, false],
      ['rent', '2026-12-05', 'Rent', -300, false],
      ['refund', '2026-12-05', 'Money back', 50, false],
      ['move', '2026-12-05', 'Transfer', 200, true]
    ]);
    expect(list({ accountId: 'b', entries: [entries[4]] })[0]).toMatchObject({ amount: 200, isMove: false });
    expect(list({ accountId: 'a', entries: [entries[4]] })[0]).toMatchObject({ amount: -200, isMove: false });
    expect(list({ month: 8 })).toEqual([]);
  });

  it('lists a whole year, and marks what the categories add up', () => {
    const all = list({ month: null });
    expect(all.map((t) => [t.id, t.date])).toEqual([['old', '2026-11-29'], ['pay', '2026-11-30'], ['rent', '2026-12-05'], ['refund', '2026-12-05'], ['move', '2026-12-05']]);
    const spent = {};
    all.filter((t) => t.isSpend).forEach((t) => { spent[t.category] = (spent[t.category] || 0) - t.amount; });
    const [year] = buildBreakdown({ entries, periods, today: '2026-12-10' }).years;
    expect(year.categories.map((c) => [c.name, c.amount])).toEqual([['Rent', 300]]);
    expect(spent).toEqual({ Rent: 300, Food: -10 });
    expect(list({ year: 2025, month: null })).toEqual([]);
  });

  it('puts each entry on the day the breakdown counts it', () => {
    // Filed in November although dated on December's first day
    expect(list({ month: 11 })).toMatchObject([{ id: 'old', date: '2026-11-29' }]);
    const dec = month(buildBreakdown({ entries, periods, today: '2026-12-10' }), '2026-12');
    const spent = dec.everydayByDay.map((v, i) => v + dec.billsByDay[i]);
    const listed = spent.map(() => 0);
    list().filter((t) => !t.isMove && t.id !== 'pay').forEach((t) => { listed[(Date.parse(t.date) - Date.parse(dec.start)) / 86400000] -= t.amount; });
    expect(listed).toEqual(spent);
  });
});

describe('refunds linked to a spend', () => {
  const periods = [{ id: 'nov', year: 2026, month: 11 }, { id: 'dec', year: 2026, month: 12 }];
  const shoes = e('2026-11-20', 1000, { id: 'shoes', monthId: 'nov', name: 'Shoes', category: 'Clothes', accountId: 'a' });
  const back = e('2026-12-03', -300, { id: 'back', monthId: 'dec', name: 'Shoes refund', category: 'Refund', accountId: 'b', refundTargetTransactionId: 'shoes' });
  const refundOf = { date: shoes.date, monthId: 'nov', category: 'Clothes', origin: shoes.origin, goalId: null, isBill: false, accountId: 'a' };
  const first = e('2026-11-01', 10, { id: 'tea', monthId: 'nov', accountId: 'a' });
  const build = (accountId = null) => buildBreakdown({ entries: [first, shoes, { ...back, refundOf }], periods, today: '2026-12-10', balanceNow: 500, accountId });

  it("comes off the spend's day, month and category, while balances move on its own day", () => {
    const b = build();
    const [nov, dec] = [month(b, '2026-11'), month(b, '2026-12')];
    expect(nov.spent).toBe(710);
    expect(nov.categories.find((c) => c.name === 'Clothes')).toMatchObject({ amount: 700, count: 1 });
    expect(nov.everydayByDay[19]).toBe(700);
    expect(dec.spent).toBe(0);
    expect(dec.endBalance).toBe(500);
    expect(nov.endBalance).toBe(200);
    expect(b.years[0].categories.some((c) => c.name === 'Refund')).toBe(false);
  });

  it("lowers the spending of the spend's account, and is only money back on the account it was paid to", () => {
    expect(month(build('a'), '2026-11')).toMatchObject({ spent: 710, endBalance: 500 });
    const onB = month(build('b'), '2026-12');
    expect(onB).toMatchObject({ spent: 0, moneyOut: -300, endBalance: 500 });
  });

  it('lists the spend at its net amount with the refund under it', () => {
    const list = (m) => listEntries({ entries: [first, { ...shoes, refunds: [back] }, back], periods, today: '2026-12-10', year: 2026, month: m });
    const spend = list(11).find((t) => t.id === 'shoes');
    expect(spend).toMatchObject({ amount: -700, isSpend: true, isMove: false, refunds: [{ id: 'back', date: '2026-12-03', name: 'Shoes refund', amount: 300 }] });
    // Its spend is in another month: listed as money in, and not as spending
    expect(list(12)).toEqual([{ id: 'back', date: '2026-12-03', name: 'Shoes refund', category: 'Refund', amount: 300, isMove: false, isSpend: false }]);
    expect(list(null).map((t) => t.id)).toEqual(['tea', 'shoes']);
  });

  it('a spend refunded in full stays listed at zero', () => {
    const [t] = listEntries({ entries: [shoes, { ...back, amount: -1000 }], periods, today: '2026-12-10', year: 2026, month: 11 });
    expect(t).toMatchObject({ id: 'shoes', amount: 0, isMove: false, isSpend: true });
  });
});
