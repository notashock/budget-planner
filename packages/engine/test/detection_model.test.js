import { describe, it, expect } from 'vitest';
import { trainDetectionModel, learnDetection, predictDetection } from '../src/detectionModel.js';

const now = Date.UTC(2026, 11, 30);
const day = 86400000;
const alert = (over = {}) => ({
  direction: 'debit', amount: 45000, bankCode: 'AXIS', last4: '7788', instrument: 'account', counterparty: 'SWIGGY',
  receivedAt: new Date(now - day).toISOString(), ...over
});
const at = (daysAgo) => now - daysAgo * day;

describe('detection model', () => {
  it('preselects nothing before it has learned anything', () => {
    const model = trainDetectionModel([], { now });
    expect(predictDetection(model, alert())).toEqual({ kind: null, account: null, other: null });
  });

  it('the account picked last time for these digits is preselected next time', () => {
    const model = trainDetectionModel([{ detection: alert(), answer: { kind: 'spend', accountId: 'axis', at: at(3) } }], { now });
    expect(predictDetection(model, alert({ counterparty: 'ZOMATO' })).account).toMatchObject({ label: 'axis', from: 'remembered' });
  });

  it('a changed preselection is learned at once', () => {
    const history = [1, 2, 3, 4, 5].map((n) => ({ detection: alert(), answer: { kind: 'spend', accountId: 'hdfc', at: at(20 - n) } }));
    history.push({ detection: alert(), answer: { kind: 'spend', accountId: 'axis', at: at(1) } });
    const model = trainDetectionModel(history, { now });
    expect(predictDetection(model, alert()).account.label).toBe('axis');
    expect(model.changes).toBe(1);
  });

  it('learns an unseen payee from what it has in common with past ones', () => {
    // Rent to a landlord every month from HDFC by NEFT is a transfer to the savings account
    const history = [];
    for (let m = 1; m <= 6; m += 1) {
      history.push({ detection: alert({ bankCode: 'HDFC', last4: '1234', counterparty: `RAMESH RENT ${m}`, amount: 2500000, isTransfer: true }), answer: { kind: 'transfer', accountId: 'hdfc', otherAccountId: 'sbi', at: at(200 - m * 30) } });
      history.push({ detection: alert({ counterparty: `CAFE ${m}`, amount: 30000 }), answer: { kind: 'spend', accountId: 'axis', at: at(200 - m * 30 + 1) } });
    }
    const model = trainDetectionModel(history, { now });
    const guess = predictDetection(model, alert({ bankCode: 'HDFC', last4: '1234', counterparty: 'RAMESH RENT DEC', amount: 2500000, isTransfer: true }), { accounts: ['hdfc', 'sbi', 'axis'] });
    expect(guess.kind).toMatchObject({ label: 'transfer' });
    expect(guess.other).toMatchObject({ label: 'sbi' });
    expect(predictDetection(model, alert({ counterparty: 'CAFE NEW', amount: 25000 })).kind).toMatchObject({ label: 'spend' });
  });

  it('a credit is only ever income, refund or transfer', () => {
    const model = trainDetectionModel([{ detection: alert({ direction: 'credit', counterparty: 'MYNTRA', isReversal: true }), answer: { kind: 'refund', accountId: 'axis', at: at(5) } }], { now });
    expect(predictDetection(model, alert({ direction: 'credit', counterparty: 'MYNTRA' })).kind.label).toBe('refund');
    expect(predictDetection(model, alert({ direction: 'debit', counterparty: 'MYNTRA' })).kind).toBeNull();
    // An answer that doesn't fit the direction teaches nothing
    learnDetection(model, alert(), { kind: 'income', accountId: 'axis' });
    expect(model.answers).toBe(1);
  });

  it('one transfer does not make every payee a transfer', () => {
    const model = trainDetectionModel([{ detection: alert({ counterparty: 'LANDLORD R' }), answer: { kind: 'transfer', accountId: 'axis', otherAccountId: 'sbi', at: at(3) } }], { now });
    expect(predictDetection(model, alert({ counterparty: 'LANDLORD R' })).kind.label).toBe('transfer');
    expect(predictDetection(model, alert())).toMatchObject({ kind: null, other: null });
  });

  it('never preselects an account that can no longer be picked', () => {
    const model = trainDetectionModel([{ detection: alert(), answer: { kind: 'spend', accountId: 'closed', at: at(3) } }], { now });
    expect(predictDetection(model, alert(), { accounts: ['axis', 'hdfc'] }).account).toBeNull();
  });
});
