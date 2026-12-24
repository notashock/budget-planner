import React from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { AlertTriangleIcon, CheckCircleIcon } from './Icons.jsx';

/**
 * Card spending that is not on a bill yet (ADR 0083). It is the next bill, so it is
 * never taken out of today's money; this only says whether today's balance could
 * clear it and what that would cost. The engine works out the figures and wording.
 */
export function UnbilledCardsNotice({ unbilled = null, currencySymbol = '₹' }) {
  if (!unbilled || !(unbilled.amount > 0)) return null;
  // The icon carries the status; the colour is always the accent
  const Icon = unbilled.status === 'free' ? CheckCircleIcon : AlertTriangleIcon;
  return (
    <section className="unbilled-notice" aria-label="Unbilled on cards" data-testid="unbilled-notice">
      <div className="unbilled-head">
        <span className="unbilled-title">Unbilled on cards</span>
        <span className="unbilled-amount tabular-nums">{formatCurrencyWhole(unbilled.amount, currencySymbol)}</span>
      </div>
      {unbilled.dueDate && <p className="unbilled-sub">Due {formatDisplayDate(unbilled.dueDate, false)}</p>}
      <p className="unbilled-message">
        <Icon size={14} />
        <span>{unbilled.message}</span>
      </p>
    </section>
  );
}
