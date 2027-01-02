import React from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { PaySources } from './CardPayability.jsx';

/**
 * Card spending that is not on a bill yet (ADR 0083). It is the next bill, so it is
 * never taken out of today's money; this only shows what today's balance could
 * clear it from. The engine works out the figures.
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
      <PaySources
        fromFree={unbilled.fromFree}
        fromSavings={(unbilled.fromSavings || 0) + (unbilled.fromMinimum || 0)}
        shortfall={unbilled.shortfall}
        currencySymbol={currencySymbol}
      />
    </section>
  );
}
