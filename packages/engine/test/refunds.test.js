import { describe, it, expect } from 'vitest';
import { getRefundedAmount, getRefundableRemaining, linkRefunds, nestRefunds } from '../src/index.js';

describe('refunds linked to one spend (ADR 0062)', () => {
  const spend = { id: 's1', amount: 126024, status: 'successful' };
  const r1 = { id: 'r1', amount: -16000, refundTargetTransactionId: 's1' };
  const r2 = { id: 'r2', amount: -30000, refundTargetTransactionId: 's1' };
  const other = { id: 'r9', amount: -50000, refundTargetTransactionId: 's2' };
  const unlinked = { id: 'r8', amount: -7000 };

  it('remaining goes down with each linked refund', () => {
    expect(getRefundableRemaining(spend, [spend])).toBe(126024);
    expect(getRefundableRemaining(spend, [spend, r1])).toBe(110024);
    expect(getRefundableRemaining(spend, [spend, r1, r2])).toBe(80024);
  });

  it('only counts refunds linked to this spend', () => {
    expect(getRefundedAmount('s1', [spend, r1, other, unlinked])).toBe(16000);
  });

  it('never goes below zero, even if refunds already add up to more than the spend', () => {
    const big = { id: 'r3', amount: -200000, refundTargetTransactionId: 's1' };
    expect(getRefundableRemaining(spend, [r1, big])).toBe(0);
  });

  it('leaves out the refund being edited', () => {
    expect(getRefundableRemaining(spend, [r1, r2], { excludeId: 'r2' })).toBe(110024);
  });

  it('matches ids given as _id too', () => {
    const s = { _id: 's1', amount: 1000 };
    expect(getRefundableRemaining(s, [{ _id: 'x', amount: -400, refundTargetTransactionId: 's1' }])).toBe(600);
  });
});

describe('a spend shown with its refunds under it', () => {
  const spend = { id: 's1', amount: 1000, date: '2026-11-20' };
  const r1 = { id: 'r1', amount: -200, date: '2026-11-22', refundTargetTransactionId: 's1' };
  const r2 = { id: 'r2', amount: -300, date: '2026-12-02', refundTargetTransactionId: 's1' };
  const loose = { id: 'r3', amount: -50, date: '2026-11-23' };

  it('nets every refund once, from the list or sent with the spend', () => {
    const sent = { ...spend, refunds: [{ ...r1, amount: -999 }, r2] };
    const links = linkRefunds([sent, r1, loose]);
    expect(links.refundsOf(sent).map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(links.netAmount(sent)).toBe(500);
    expect(links.netAmount(loose)).toBe(-50);
    expect(links.spendOf(r1)).toBe(sent);
    expect(links.spendOf(loose)).toBeUndefined();
  });

  it('leaves out a refund that is not settled, and never goes below zero', () => {
    expect(linkRefunds([spend, { ...r1, status: 'planned' }]).netAmount(spend)).toBe(1000);
    expect(linkRefunds([spend, { ...r1, amount: -5000 }]).netAmount(spend)).toBe(0);
  });

  it('puts refunds under their spend, and leaves others where they are', () => {
    const list = [loose, r1, spend];
    const nested = nestRefunds(list, linkRefunds(list));
    expect(nested.map((t) => [t.id, t.refundOf?.id])).toEqual([['r3', undefined], ['s1', undefined], ['r1', 's1']]);
    expect(nestRefunds([r1], linkRefunds(list)).map((t) => t.id)).toEqual(['r1']);
  });
});
