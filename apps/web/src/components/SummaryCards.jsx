import React from 'react';
import {
  formatCurrency,
  formatCurrencyWhole,
  getNetPosition
} from '@budget/engine';

export function IrregularHeroCards({ metrics = {}, currencySymbol = '₹' }) {
  const {
    smoothedMonthlyIncome = 0,
    trailing12mIncome = 0,
    currentBalance = 0,
    avgMonthlySpending = 0,
    trailing12mSpending = 0,
    monthsOfHistory = 12
  } = metrics || {};

  const periodLabel = `Last ${monthsOfHistory} month${monthsOfHistory === 1 ? '' : 's'}`;

  const { net, savingsRate } = getNetPosition(trailing12mIncome, trailing12mSpending);

  return (
    <div className="irr-hero-grid">
      <div className="summary-card kpi-card">
        <span className="summary-label">Smoothed income</span>
        <span className="summary-value text-net-positive">
          {formatCurrencyWhole(smoothedMonthlyIncome, currencySymbol)}<span className="irr-unit"> / mo</span>
        </span>
        <span className="kpi-subtext">{periodLabel}: {formatCurrencyWhole(trailing12mIncome, currencySymbol)}</span>
      </div>

      <div className="summary-card kpi-card">
        <span className="summary-label">Avg monthly spending</span>
        <span className="summary-value">
          {formatCurrencyWhole(avgMonthlySpending, currencySymbol)}<span className="irr-unit"> / mo</span>
        </span>
        <span className="kpi-subtext">{periodLabel}: {formatCurrencyWhole(trailing12mSpending, currencySymbol)}</span>
      </div>

      <div className={`summary-card kpi-card ${net < 0 ? 'kpi-card-negative' : ''}`}>
        <span className="summary-label">Savings rate</span>
        <span className={`summary-value ${net < 0 ? 'text-breached' : ''}`}>
          {savingsRate === null ? '—' : `${Math.round(savingsRate * 100)}%`}
        </span>
        <span className="kpi-subtext">
          {savingsRate === null
            ? `No income in the last ${monthsOfHistory} month${monthsOfHistory === 1 ? '' : 's'}`
            : `${net >= 0 ? '+' : ''}${formatCurrencyWhole(net, currencySymbol)} kept over ${monthsOfHistory} month${monthsOfHistory === 1 ? '' : 's'}`}
        </span>
      </div>

      <div className="summary-card kpi-card">
        <span className="summary-label">Total liquid balance</span>
        <span className="summary-value">{formatCurrencyWhole(currentBalance, currencySymbol)}</span>
        <span className="kpi-subtext">Across all accounts</span>
      </div>
    </div>
  );
}

/**
 * Quarter-by-quarter income vs spending as paired bars (two series, one
 * shared scale), with net printed in text. The table below it carries the
 * exact figures for screen readers and anyone who prefers numbers.
 */
export function QuarterlyBars({ quarters = [], currencySymbol = '₹' }) {
  if (!quarters || quarters.length === 0) return null;
  const max = quarters.reduce((m, q) => Math.max(m, q.income || 0, q.spending || 0), 0) || 1;

  return (
    <div className="qbars" aria-hidden="true">
      <ul className="cat-legend">
        <li><span className="cat-swatch qbar-income" />Income</li>
        <li><span className="cat-swatch qbar-spending" />Spending</li>
      </ul>
      {quarters.map((q) => (
        <div key={q.key} className="qbar-row">
          <span className="qbar-label">{q.key}</span>
          <span className="qbar-pair">
            <span className="qbar qbar-income" style={{ width: `${((q.income || 0) / max) * 100}%` }} />
            <span className="qbar qbar-spending" style={{ width: `${((q.spending || 0) / max) * 100}%` }} />
          </span>
          <span className={`qbar-net tabular-nums ${q.net >= 0 ? 'net-in' : 'net-out'}`}>
            {q.net >= 0 ? '+' : ''}{formatCurrency(q.net, currencySymbol)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function QuarterlyBreakdownTable({ quarters = [], currencySymbol = '₹' }) {
  if (!quarters || quarters.length === 0) {
    return (
      <div className="irr-empty">
        <p>No quarterly transaction history found yet.</p>
        <p className="kpi-subtext">Transactions you log will be automatically aggregated by quarter and year.</p>
      </div>
    );
  }

  return (
    <>
      <QuarterlyBars quarters={quarters} currencySymbol={currencySymbol} />
      <div className="irr-table-wrap">
        <table className="irr-table">
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">Income</th>
              <th scope="col">Spending</th>
              <th scope="col">Net savings</th>
            </tr>
          </thead>
          <tbody>
            {quarters.map((q) => (
              <tr key={q.key}>
                <td className="irr-period">{q.key}</td>
                <td className="tabular-nums text-net-positive">+{formatCurrency(q.income, currencySymbol)}</td>
                <td className="tabular-nums">−{formatCurrency(q.spending, currencySymbol)}</td>
                <td className={`tabular-nums irr-net ${q.net >= 0 ? 'text-net-positive' : 'text-breached'}`}>
                  {q.net >= 0 ? '+' : ''}{formatCurrency(q.net, currencySymbol)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
