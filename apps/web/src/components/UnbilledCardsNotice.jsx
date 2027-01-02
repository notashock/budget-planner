import React from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';

/**
 * Card spending that is not on a bill yet (ADR 0083). It is the next bill, so it is
 * never taken out of today's money.
 * Sits inside the Due soon card.
 */
export function UnbilledCardsNotice({ unbilled = null, currencySymbol = '₹' }) {
  if (!unbilled || !(unbilled.amount > 0)) return null;
  return (
    <section className="unbilled-notice" aria-label="Unbilled on cards" data-testid="unbilled-notice">
      <div className="pic-head">
        <span className="pic-title">Unbilled on cards</span>
        <span className="pic-total tabular-nums">{formatCurrencyWhole(unbilled.amount, currencySymbol)}</span>
      </div>
      {unbilled.dueDate && <p className="pic-sub">Due {formatDisplayDate(unbilled.dueDate, false)}</p>}
    </section>
  );
}
