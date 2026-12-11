import React from 'react';
import { formatCurrency } from '@budget/engine';

/**
 * Money, formatted the same way everywhere.
 *   mode="summary" (default): whole rupees, for headline figures (Plan, Accounts, Goals).
 *   mode="detail": paise, for lists, forms and statements.
 * `value` is in minor units (paise). `signed` prefixes + for money in.
 * `tone`: 'auto' colours money in green, 'none' keeps the text colour.
 */
export function formatAmount(value, { mode = 'summary', symbol = '₹', signed = false } = {}) {
  const minor = Number(value) || 0;
  const text = formatCurrency(mode === 'summary' ? Math.round(minor / 100) * 100 : minor, symbol, 100, { decimals: mode === 'summary' ? 0 : 2 });
  return signed && minor > 0 ? `+${text}` : text;
}

export function Amount({ value, mode = 'summary', symbol = '₹', signed = false, tone = 'none', size, className = '', ...rest }) {
  const minor = Number(value) || 0;
  const toneClass = tone === 'auto' && minor > 0 ? 'ui-amount-in' : '';
  return (
    <span
      className={['ui-amount', 'tabular-nums', size ? `ui-amount-${size}` : '', toneClass, className].filter(Boolean).join(' ')}
      {...rest}
    >
      {formatAmount(minor, { mode, symbol, signed })}
    </span>
  );
}
