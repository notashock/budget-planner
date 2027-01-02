import React from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';

const TONE = { free: 'good', savings: 'warn', short: 'bad' };

/** Where the money for a payment comes from: free money, savings, and what neither covers. A bar and its figures. */
export function PaySources({ fromFree = 0, fromSavings = 0, shortfall = 0, currencySymbol = '₹' }) {
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const parts = [
    { key: 'good', label: 'Free money', amount: fromFree },
    { key: 'warn', label: 'Savings', amount: fromSavings },
    { key: 'bad', label: 'Short', amount: shortfall }
  ].filter((p) => p.amount > 0);
  return (
    <>
      <div className="pay-bar" aria-hidden="true">
        {parts.map((p) => <span key={p.key} className={`tone-${p.key}`} style={{ flexGrow: p.amount }} />)}
      </div>
      <dl className="pay-parts">
        {parts.map((p) => (
          <div key={p.key} className={`tone-${p.key}`}>
            <dt>{p.label}</dt>
            <dd className="tabular-nums">{money(p.amount)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/**
 * A card's payability (ADR 0109): what pays each bill, the money there will be on the due date, and how
 * much more can go on the card. Figures and their names only, no advice.
 */
export function CardPayability({ payability, currencySymbol = '₹' }) {
  const { money: m, bills } = payability;
  if (!m || !bills) return null;
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const signed = (v, sign) => (v === 0 ? money(0) : `${sign}${money(v)}`);
  const facts = (rows) => (
    <dl className="cc-facts">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="tabular-nums">{value}</dd></div>)}
    </dl>
  );
  return (
    <section className={`cc-payability tone-${TONE[payability.status]}`} aria-label="Payability" data-testid="card-payability">
      <div className="cc-pay-head">
        <h3>Payability</h3>
        {bills.length > 0 && <span className="cc-payability-band">{payability.bandLabel}</span>}
      </div>
      {bills.map((b) => (
        <div key={b.kind} className="cc-pay-bill">
          <div className="cc-pay-head">
            <span>{b.kind === 'billed' ? 'Bill' : 'Next bill, expected'}{b.dueDate && <small>Due {formatDisplayDate(b.dueDate, false)}</small>}</span>
            <strong className="tabular-nums">{money(b.amount)}</strong>
          </div>
          <PaySources {...b} currencySymbol={currencySymbol} />
        </div>
      ))}
      <div className="cc-pay-group">
        <div className="cc-pay-head">
          <h4>Free money by {formatDisplayDate(m.date, false)}</h4>
          <strong className="tabular-nums">{money(m.free)}</strong>
        </div>
        {facts([
          ['Balance now', money(m.balance)],
          ['Income', signed(m.income, '+')],
          ['Expenses', m.expenses < 0 ? signed(-m.expenses, '+') : signed(m.expenses, '−')],
          [`Everyday, ${money(m.everydayRate)}/day`, signed(m.everyday, '−')],
          ['Savings', signed(m.savings, '−')],
          ...(m.otherCards > 0 ? [['Other cards', signed(m.otherCards, '−')]] : [])
        ])}
      </div>
      <div className="cc-pay-group">
        <div className="cc-pay-head"><h4>Left to spend on card</h4></div>
        {facts([
          ['Before savings', money(payability.leftBeforeSavings)],
          ['With savings', money(payability.leftWithSavings)],
          ['Your pace', `${money(payability.rate)}/day`]
        ])}
      </div>
    </section>
  );
}
