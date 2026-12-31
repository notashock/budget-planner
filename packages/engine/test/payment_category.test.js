import { describe, it, expect } from 'vitest';
import { trainPaymentModel, recallPayment, predictFromHabits, tidyPayee } from '../src/index.js';

const now = Date.UTC(2026, 11, 30);
const day = 86400000;
// 09:00 and 21:00 in India
const morning = (daysAgo) => new Date(now - daysAgo * day + 3.5 * 3600000).toISOString();
const night = (daysAgo) => new Date(now - daysAgo * day + 15.5 * 3600000).toISOString();
const paid = (payee, amount, label, over = {}) => ({ payee, amount, label, accountId: 'hdfc', paidAt: morning(5), at: morning(5), ...over });

describe('payment category model', () => {
  it('tells one payee\'s payments apart by amount', () => {
    const model = trainPaymentModel([
      ...[1, 2, 3, 4].map(() => paid('RAVI KUMAR', 2000, 'Food')),
      paid('RAVI KUMAR', 800000, 'Utilities'),
      paid('RAVI KUMAR', 1500, 'Food')
    ], { now });
    expect(recallPayment(model, { payee: 'ravi kumar', amount: 2500, accountId: 'hdfc' })).toBe('Food');
    expect(recallPayment(model, { payee: 'Ravi Kumar', amount: 850000, accountId: 'hdfc' })).toBe('Utilities');
  });

  it('tells them apart by account and time when the amounts are the same', () => {
    const model = trainPaymentModel([
      paid('CAMPUS STORE', 5000, 'Shopping', { accountId: 'sbi', paidAt: night(9) }),
      paid('CAMPUS STORE', 5000, 'Food', { accountId: 'hdfc', paidAt: morning(8) }),
      paid('CAMPUS STORE', 5000, 'Shopping', { accountId: 'sbi', paidAt: night(7) }),
      paid('CAMPUS STORE', 5000, 'Food', { accountId: 'hdfc', paidAt: morning(6) })
    ], { now });
    expect(recallPayment(model, { payee: 'CAMPUS STORE', amount: 5000, accountId: 'hdfc', paidAt: morning(0) })).toBe('Food');
  });

  it('follows a changed answer at once', () => {
    const model = trainPaymentModel([...Array(12)].map(() => paid('SWIGGY', 30000, 'Food')).concat(paid('SWIGGY', 30000, 'Hangout')), { now });
    expect(recallPayment(model, { payee: 'SWIGGY', amount: 30000, accountId: 'hdfc', paidAt: morning(0) })).toBe('Hangout');
  });

  it('knows a payment without a payee by its account and exact amount', () => {
    const model = trainPaymentModel([paid('', 64900, 'Entertainment')], { now });
    expect(recallPayment(model, { payee: '', amount: 64900, accountId: 'hdfc' })).toBe('Entertainment');
    expect(recallPayment(model, { payee: '', amount: 64900, accountId: 'sbi' })).toBeNull();
    expect(recallPayment(model, { payee: 'NEW', amount: 64900, accountId: 'hdfc' })).toBeNull();
  });

  it('learns habits from the combinations, for a payee never seen', () => {
    const examples = [];
    for (let i = 20; i > 0; i -= 1) {
      examples.push(paid(`GATE ${i}`, 4000, 'Travel', { paidAt: morning(i), at: morning(i) }));
      examples.push(paid(`TABLE ${i}`, 60000, 'Food', { accountId: 'axis', paidAt: night(i), at: night(i) }));
    }
    const model = trainPaymentModel(examples, { now });
    expect(predictFromHabits(model, { payee: 'XYZ', amount: 4200, accountId: 'hdfc', paidAt: morning(0) })).toMatchObject({ category: 'Travel' });
    expect(predictFromHabits(model, { payee: 'XYZ', amount: 58000, accountId: 'axis', paidAt: night(0) })).toMatchObject({ category: 'Food' });
  });

  it('says nothing about habits before there are enough entries', () => {
    const model = trainPaymentModel([paid('A1', 4000, 'Travel'), paid('B1', 4000, 'Travel')], { now });
    expect(predictFromHabits(model, { payee: 'XYZ', amount: 4000, accountId: 'hdfc' })).toBeNull();
  });
});

describe('tidyPayee', () => {
  it.each([
    ['SWIGGY*ORDER', 'Swiggy'],
    ['PYU*Myntra', 'Myntra'],
    ['UPI-SWIGGY LIMITED', 'Swiggy'],
    ['FRESH FOODS PVT LTD', 'Fresh Foods'],
    ['KFC', 'KFC'],
    ['BAKE AND CO', 'Bake and Co'],
    ['Dominos Pizza', 'Dominos Pizza'],
    ['ravi.kumar@okaxis', 'Ravi Kumar'],
    ['swiggy.rzp@axisbank', 'Swiggy'],
    ['q99887766@ybl', 'q99887766@ybl'],
    ['9876543210@paytm', '9876543210@paytm'],
    ['ATM S1BW0012', 'ATM withdrawal'],
    ['Limited', 'Limited'],
    ['', '']
  ])('%s -> %s', (from, to) => expect(tidyPayee(from)).toBe(to));
});
