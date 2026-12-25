import React from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { AlertTriangleIcon, CheckCircleIcon } from './Icons.jsx';

/**
 * Card spending that is not on a bill yet (ADR 0083). It is the next bill, so it is
 * never taken out of today's money; this only says whether today's balance could
 * clear it and what that would cost. The engine works out the figures and wording.
 * Sits inside the Due soon card, under a line.
 */
export function UnbilledCardsNotice({ unbilled = null, currencySymbol = '₹' }) {
  if (!unbilled || !(unbilled.amount > 0)) return null;
  const ok = unbilled.status === 'free';
  const Icon = ok ? CheckCircleIcon : AlertTriangleIcon;
  return (
    <section className={`unbilled-notice ${ok ? '' : 'is-warn'}`} aria-label="Unbilled on cards" data-testid="unbilled-notice">
      <div className="pic-head">
        <span className="pic-title">Unbilled on cards</span>
        <span className="pic-total tabular-nums">{formatCurrencyWhole(unbilled.amount, currencySymbol)}</span>
      </div>
      {unbilled.dueDate && <p className="pic-sub">Due {formatDisplayDate(unbilled.dueDate, false)}</p>}
      <p className="unbilled-message">
        <Icon size={14} />
        <span>{unbilled.message}</span>
      </p>
    </section>
  );
}
