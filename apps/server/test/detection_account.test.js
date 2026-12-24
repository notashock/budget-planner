import { describe, it, expect } from 'vitest';
import { resolveAccount } from '../src/domain/detectionService.js';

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
