import React, { useCallback, useEffect, useState } from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { api } from '../api.js';
import { SplitBar } from './CashAllocationBar.jsx';
import { ChevronRightIcon } from './Icons.jsx';
import { WealthMonths } from './WealthMonths.jsx';
import { Lines, Section } from './WealthRows.jsx';
import { Delta, FactList, monthName } from './breakdown/BreakdownCharts.jsx';
import { CategoryRows } from './breakdown/CategoryRows.jsx';
import { Button } from './ui/Button.jsx';

/**
 * A month that is over, on Plan and Wealth (ADR 0099). There is nothing left to spend safely in it,
 * so it shows what happened: on Plan where the money went, on Wealth what the month added.
 */

const nameOf = (key) => monthName({ year: Number(key.slice(0, 4)), month: Number(key.slice(5)) });

/** What `load` answers, read again when it changes: { data, failed, retry }. */
function useLoaded(load) {
  const [state, setState] = useState({ load: null, data: null, failed: false });
  const read = useCallback(() => {
    let live = true;
    setState({ load, data: null, failed: false });
    load()
      .then((data) => live && setState({ load, data, failed: false }))
      .catch(() => live && setState({ load, data: null, failed: true }));
    return () => { live = false; };
  }, [load]);
  useEffect(read, [read]);
  // The answer to an earlier question is not this month's
  return state.load === load ? { ...state, retry: read } : { data: null, failed: false, retry: read };
}

function Waiting({ failed, onRetry }) {
  return failed ? (
    <div className="card bd-notice" role="alert">
      <span>Could not load this month.</span>
      <Button size="sm" onClick={onRetry}>Retry</Button>
    </div>
  ) : <div className="bd-loading" aria-label="Loading" role="status">{[0, 1].map((i) => <span key={i} />)}</div>;
}

/** Where a month's income went. What was spent beyond it is a part of its own. */
function incomeParts({ income, bills, everyday, invested }) {
  const left = income - bills - everyday - invested;
  const parts = [
    { key: 'bills', label: 'Bills', className: 'alloc-committed', amount: bills },
    { key: 'everyday', label: 'Everyday', className: 'alloc-everyday', amount: everyday },
    { key: 'invested', label: 'Invested', className: 'alloc-goals', amount: invested },
    { key: 'left', label: 'Left over', className: 'alloc-free', amount: left }
  ].filter((p) => p.amount > 0);
  const all = parts.reduce((sum, p) => sum + p.amount, 0);
  return parts.map((p) => ({ ...p, share: p.amount / all }));
}

/** In place of "safe to spend" and "Due soon" on Plan. `version` changes when the month's entries do. */
export function PlanPreview({ monthKey, accountId = null, currencySymbol, version = null, detailsOpen = false, onOpenDetails }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => api.getBreakdown(accountId), [accountId, version]);
  const { data, failed, retry } = useLoaded(load);
  if (!data) return <Waiting failed={failed} onRetry={retry} />;
  const month = data.months.find((m) => m.key === monthKey);
  if (!month) return <div className="card bd-notice">No entries</div>;

  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const change = month.comparison;
  const against = change ? nameOf(change.key) : null;
  const parts = accountId ? [] : incomeParts(month);
  const big = month.biggestDay;
  return (
    <>
      <section className="summary-card month-health-hero" aria-label={`${nameOf(monthKey)} in short`} data-testid="plan-preview">
        <button type="button" className="mh-hit" onClick={onOpenDetails} aria-haspopup="dialog" aria-expanded={detailsOpen}>
          <span className="mh-value tabular-nums">{money(month.spent)}</span>
          <span className="mh-caption">
            {`spent in ${nameOf(monthKey)}`}
            {change && <Delta change={change.spent} upIsGood={false} against={against} currencySymbol={currencySymbol} />}
            {change && `vs ${against}`}
          </span>
          <span className="mh-more" aria-hidden="true"><ChevronRightIcon size={18} /></span>
        </button>
        {month.income > 0 && parts.length > 0 && <SplitBar title="Income" name="Where the income went" total={month.income} parts={parts} currencySymbol={currencySymbol} />}
      </section>
      <CategoryRows key={`${monthKey}|${accountId}`} period={month} accountId={accountId} against={against} currencySymbol={currencySymbol} />
      <FactList
        title="In short"
        facts={[
          accountId && { label: 'Money in', value: money(month.moneyIn) },
          accountId && { label: 'Money out', value: money(month.moneyOut) },
          { label: accountId ? 'Closing balance' : 'Closing net cash', value: money(month.endBalance), isBad: month.endBalance < 0 },
          { label: 'Everyday a day', value: money(month.perDay) },
          big && { label: 'Biggest day', value: money(big.amount), note: formatDisplayDate(big.date, false) },
          { label: 'No-spend days', value: String(month.noSpendDays) }
        ]}
      />
    </>
  );
}

/** In place of today's balance sheet on Wealth: holdings keep no history, so it is the month's own part. */
export function WealthPreview({ year, month: number, currencySymbol, version = null, children = null }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => api.getWealthMonth(year, number), [year, number, version]);
  const { data, failed, retry } = useLoaded(load);
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  if (!data) return <><Waiting failed={failed} onRetry={retry} />{children}</>;
  const { month, close } = data;
  if (!close) return <><div className="acct-inset acct-empty"><span>No entries</span></div>{children}</>;
  // Card spending leaves net cash when it is billed, not on the day it is spent
  const rest = close.saved - (close.income - close.spent - close.invested);
  return (
    <>
      <section className="acct-hero" aria-label="Net cash" data-testid="wealth-preview">
        <div className="acct-hero-label">{`Net cash on ${formatDisplayDate(close.on, false)}`}</div>
        <div className="acct-hero-value tabular-nums">{money(close.netCash)}</div>
        <div className="wealth-sides">
          <span>{close.saved < 0 ? 'Down' : 'Up'} <strong className="tabular-nums">{money(Math.abs(close.saved))}</strong>{` in ${nameOf(data.key)}`}</span>
        </div>
      </section>
      <div className="acct-col">
        {month && <WealthMonths months={[month]} shownMonth={month.key} currencySymbol={currencySymbol} money={money} />}
        <Section title="What changed">
          <div className="acct-inset wealth-change">
            <Lines money={money} lines={[
              { label: 'Started with', amount: close.opening },
              { label: 'Income', amount: close.income },
              { label: 'Spent', amount: -close.spent },
              close.invested !== 0 && { label: 'Invested', amount: -close.invested },
              rest !== 0 && { label: 'Card bill timing', amount: rest },
              { label: 'Ended with', amount: close.netCash, isTotal: true }
            ].filter(Boolean)} />
          </div>
        </Section>
      </div>
      <div className="acct-col">{children}</div>
    </>
  );
}
