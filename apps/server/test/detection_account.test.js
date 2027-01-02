import { describe, it, expect } from 'vitest';
import { accountFits, resolveAccount } from '../src/domain/detectionService.js';

const rows = [
  { id: 'hdfc-sav', type: 'bank', institution: 'HDFC Bank', name: 'Savings', masked: '' },
  { id: 'hdfc-cc', type: 'credit_card', institution: '', name: 'HDFC Regalia', masked: '' },
  { id: 'icici', type: 'bank', institution: 'ICICI', name: 'Salary', masked: 'XX567' },
  { id: 'sbi-cc', type: 'credit_card', institution: 'SBI Card', name: 'SimplyClick', masked: '4321' },
  { id: 'axis-1', type: 'bank', institution: 'Axis Bank', name: 'Axis 1', masked: '' },
  { id: 'axis-2', type: 'bank', institution: 'Axis Bank', name: 'Axis 2', masked: '' }
];

describe('resolveAccount', () => {
  it('uses the account digits first', () => {
    expect(resolveAccount(rows, { bankCode: 'ICICI', last4: '567', instrument: 'account' })).toBe('icici');
    expect(resolveAccount(rows, { bankCode: 'SBICARD', last4: '4321', instrument: 'card' })).toBe('sbi-cc');
  });

  it('falls back to the only account of that kind at that bank', () => {
    expect(resolveAccount(rows, { bankCode: 'HDFC', last4: '1234', instrument: 'account' })).toBe('hdfc-sav');
    expect(resolveAccount(rows, { bankCode: 'HDFC', last4: '5678', instrument: 'card' })).toBe('hdfc-cc');
  });

  it('never picks an account whose saved digits differ', () => {
    expect(resolveAccount(rows, { bankCode: 'ICICI', last4: '999', instrument: 'account' })).toBeNull();
  });

  it('leaves two candidates alone unless the user picked one before', () => {
    expect(resolveAccount(rows, { bankCode: 'AXIS', last4: '1111', instrument: 'account' })).toBeNull();
    expect(resolveAccount(rows, { bankCode: 'AXIS', last4: '1111', instrument: 'account' }, 'axis-2')).toBe('axis-2');
  });

  it('ignores a learned account that is gone', () => {
    expect(resolveAccount(rows, { bankCode: 'AXIS', last4: '1111' }, 'deleted')).toBeNull();
  });
});

describe('resolveAccount: what the message says comes first', () => {
  const own = [
    { id: 'hdfc-sav', type: 'bank', institution: 'HDFC Bank', name: 'Savings', masked: 'XX5678' },
    { id: 'hdfc-cc', type: 'credit_card', institution: '', name: 'HDFC Pixel', masked: '' },
    { id: 'sbi-sav', type: 'bank', institution: 'SBI', name: 'Savings', masked: '' },
    { id: 'icici', type: 'bank', institution: 'ICICI Bank', name: 'Joint', masked: '1234' }
  ];
  const at = (d) => resolveAccount(own, { bankCode: 'HDFC', last4: null, instrument: 'card', snippet: '', ...d });

  it('puts a debit card alert on the bank account, whatever the card digits are', () => {
    expect(at({ last4: '3333', snippet: 'Rs 500 spent on your HDFC Bank Debit Card ending 3333' })).toBe('hdfc-sav');
  });

  it('puts a credit card alert on the credit card, also when it gives no digits', () => {
    expect(at({ last4: '4477', snippet: 'Rs 500 spent on your HDFC Bank Credit Card ending 4477' })).toBe('hdfc-cc');
    expect(at({ snippet: 'We have received payment of INR 500 on your Pixel Play credit card' })).toBe('hdfc-cc');
  });

  it('never puts a credit card alert on a bank account', () => {
    expect(at({ bankCode: 'SBICARD', last4: '4321' })).toBeNull();
    expect(at({ last4: '5678', snippet: 'Rs 500 spent on your HDFC Bank Credit Card ending 5678' })).toBe('hdfc-cc');
  });

  it('never matches digits at another bank, except for the other side of a transfer', () => {
    expect(at({ bankCode: 'AXIS', last4: '1234', instrument: 'account' })).toBeNull();
    expect(resolveAccount(own, { bankCode: 'AXIS', last4: '1234', instrument: 'account' }, null, { digitsOnly: true })).toBe('icici');
  });

  it('does not take "Bank" in Bank of Baroda for any bank', () => {
    expect(at({ bankCode: 'BOB', last4: '9999', instrument: 'account' })).toBeNull();
  });

  it('matches 4 digits to an account saved with 3', () => {
    expect(resolveAccount([{ id: 'x', type: 'bank', name: 'ICICI', masked: 'XX567' }], { bankCode: 'ICICI', last4: '4567', instrument: 'account' })).toBe('x');
  });

  it('knows which accounts a model guess may use', () => {
    const credit = { instrument: 'card', snippet: 'spent on your Credit Card' };
    expect(own.filter((a) => accountFits(a, credit)).map((a) => a.id)).toEqual(['hdfc-cc']);
    expect(own.every((a) => accountFits(a, { instrument: 'card', snippet: 'HDFC Bank Card 5678' }))).toBe(true);
  });
});
