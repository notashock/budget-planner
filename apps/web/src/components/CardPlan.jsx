import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { api } from '../api.js';
import { AnimatedModal } from './AnimatedModal.jsx';
import { Button } from './ui/Button.jsx';
import { IconButton } from './ui/IconButton.jsx';
import { ChevronLeftIcon, ChevronRightIcon } from './Icons.jsx';
import { ChartCard, EntryRows, MonthBars, PaceLines, StatCard, monthName } from './breakdown/BreakdownCharts.jsx';
import { CategoryRows } from './breakdown/CategoryRows.jsx';

const ConfirmBillForm = lazy(() => import('./CardsPanel.jsx').then((m) => ({ default: m.ConfirmBillForm })));

const FIRST_BILLS = 4;
const FIRST_DAYS = 5;
const CHART_MONTHS = 12;

const day = (iso) => formatDisplayDate(iso, false);
const sum = (list, of) => list.reduce((total, x) => total + of(x), 0);

/** Loads again when `version` changes, keeping what is shown until the answer comes. */
function useLoaded(load, version) {
  const [state, setState] = useState({ data: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    load()
      .then((data) => { if (live) setState({ data, failed: false }); })
      .catch(() => { if (live) setState((s) => ({ ...s, failed: !s.data })); });
    return () => { live = false; };
  }, [load, version, attempt]);
  return { ...state, retry: () => { setState({ data: null, failed: false }); setAttempt((n) => n + 1); } };
}

function Failed({ children, onRetry }) {
  return (
    <div className="bd-day-note" role="alert">
      {children}
      <Button size="sm" onClick={onRetry}>Retry</Button>
    </div>
  );
}

/** Where a bill stands, in a word or two. */
export function billStatus(bill) {
  if (bill.state === 'draft') return { text: `Ready to check · due ${day(bill.dueDate)}`, tone: 'warn' };
  if (bill.state === 'overdue') return { text: `Overdue since ${day(bill.dueDate)}`, tone: 'bad' };
  if (bill.state === 'partial') return { text: `Part paid · due ${day(bill.dueDate)}`, tone: '' };
  if (bill.state === 'paid') return { text: bill.paidLate ? 'Paid late' : 'Paid', tone: 'good' };
  if (bill.state === 'carried') return { text: 'Moved to next bill', tone: '' };
  return { text: `Due ${day(bill.dueDate)}`, tone: '' };
}

/** A card's bills, newest first: the one to pay with its action, then the ones before it. */
export function CardBills({ card, version, currencySymbol = '₹', isReviewMode = false, onPayBill, onChanged }) {
  const load = useCallback(() => api.getCard(card.id), [card.id]);
  const { data, failed, retry } = useLoaded(load, version);
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState(null);
  const money = (v) => formatCurrencyWhole(v || 0, currencySymbol);

  const bills = (data?.statements || []).filter((b) => b.amount > 0);
  const shown = showAll ? bills : bills.slice(0, FIRST_BILLS);
  const due = data?.openBill;

  const confirmed = ({ payNext } = {}) => {
    setConfirming(null);
    retry();
    onChanged?.();
    if (payNext) onPayBill?.(card);
  };

  return (
    <section className="summary-card plan-insight-card" aria-labelledby="card-bills-title" data-testid="card-bills">
      <div className="pic-head">
        <h3 id="card-bills-title" className="pic-title">Bills</h3>
        {due && <span className="pic-total tabular-nums">{money(due.remaining)}</span>}
      </div>
      {failed && <Failed onRetry={retry}>Could not load bills.</Failed>}
      {data && bills.length === 0 && <div className="bd-day-note">No bills yet</div>}
      {shown.length > 0 && (
        <ul className="upcoming-list">
          {shown.map((bill) => {
            const status = billStatus(bill);
            const isDue = bill.id === due?.statementId;
            return (
              <li key={bill.id} className="upcoming-row">
                <span className="upcoming-main">
                  <span className="upcoming-name">{`${day(bill.cycleStart)} – ${day(bill.cycleEnd)}`}</span>
                  <span className={`upcoming-when ${status.tone ? `pcard-${status.tone}` : ''}`}>{status.text}</span>
                </span>
                <span className="pcard-figures tabular-nums">
                  <span className="upcoming-amount">{money(bill.amount)}</span>
                  {bill.paid > 0 && bill.remaining > 0 && <span className="upcoming-when">{money(bill.paid)} paid</span>}
                </span>
                {isDue && !isReviewMode && (
                  <Button size="sm" variant="primary" onClick={() => (due.isDraft ? setConfirming(bill) : onPayBill?.(card))}>
                    {due.isDraft ? 'Confirm' : 'Pay bill'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {bills.length > shown.length && <Button size="sm" onClick={() => setShowAll(true)}>{`Show all ${bills.length}`}</Button>}

      <AnimatedModal isOpen={Boolean(confirming)} onClose={() => setConfirming(null)} dataTestId="card-bill-modal" title={`Confirm ${card.name} bill`}>
        {confirming && (
          <Suspense fallback={null}>
            <ConfirmBillForm card={data} statement={confirming} currencySymbol={currencySymbol} onSaved={confirmed} />
          </Suspense>
        )}
      </AnimatedModal>
    </section>
  );
}

/** The card's entries in a month, newest day first, each day with what was spent on it. */
function CardDays({ month, accountId, version, currencySymbol }) {
  const load = useCallback(() => api.getBreakdownEntries(month.year, month.month, accountId), [month.year, month.month, accountId]);
  const { data, failed, retry } = useLoaded(load, version);
  const [showAll, setShowAll] = useState(false);

  const byDate = new Map();
  [...(data || [])].reverse().forEach((t) => byDate.set(t.date, [...(byDate.get(t.date) || []), t]));
  const days = [...byDate];
  const shown = showAll ? days : days.slice(0, FIRST_DAYS);
  return (
    <ChartCard title="Day by day" meta={data?.length > 0 && <span>{`${data.length} ${data.length === 1 ? 'entry' : 'entries'}`}</span>}>
      {failed && <Failed onRetry={retry}>Could not load entries.</Failed>}
      {data && days.length === 0 && <div className="bd-day-note">No entries</div>}
      {shown.map(([date, entries]) => {
        const spent = -sum(entries.filter((t) => !t.isMove), (t) => t.amount);
        return (
          <div key={date} className="cplan-day">
            <div className="bd-day-head">
              <span>{formatDisplayDate(date, true)}</span>
              {spent > 0 && <strong className="tabular-nums">{formatCurrencyWhole(spent, currencySymbol)}</strong>}
            </div>
            <EntryRows
              entries={entries}
              noteOf={(t) => (t.isMove ? 'Payment' : t.category !== t.name ? t.category : null)}
              currencySymbol={currencySymbol}
            />
          </div>
        );
      })}
      {days.length > shown.length && <Button size="sm" onClick={() => setShowAll(true)}>{`Show all ${days.length} days`}</Button>}
    </ChartCard>
  );
}

/** One card month by month: spending and payments, its pace, its entries by day and its categories. */
export function CardMonths({ card, monthKey, version, currencySymbol = '₹' }) {
  const load = useCallback(() => api.getBreakdown(card.id), [card.id]);
  const { data, failed, retry } = useLoaded(load, version);
  const [pickedKey, setPickedKey] = useState(monthKey);

  if (failed) return <div className="card bd-notice"><Failed onRetry={retry}>Could not load this card.</Failed></div>;
  if (!data) return <div className="bd-loading" aria-label="Loading" role="status">{[0, 1, 2, 3].map((i) => <span key={i} />)}</div>;
  const { months } = data;
  if (months.length === 0) return null;

  const month = months.find((m) => m.key === pickedKey) || months[months.length - 1];
  const at = months.indexOf(month);
  const end = Math.max(at + 1, Math.min(months.length, CHART_MONTHS), at >= months.length - CHART_MONTHS ? months.length : 0);
  const charted = months.slice(Math.max(0, end - CHART_MONTHS), end);
  const history = months.slice(Math.max(0, at - CHART_MONTHS + 1), at + 1);
  const c = month.comparison;
  const against = c ? monthName({ month: Number(c.key.slice(5)) }) : null;
  const money = (v) => formatCurrencyWhole(v || 0, currencySymbol);
  const shared = { against, currencySymbol };
  return (
    <section className="bd" aria-label="By month" data-testid="card-months">
      <div className="bd-toolbar">
        <div className="bd-stepper">
          <IconButton label="Month before" disabled={at === 0} onClick={() => setPickedKey(months[at - 1].key)}><ChevronLeftIcon size={16} /></IconButton>
          <span aria-live="polite">{monthName(month, true)}</span>
          <IconButton label="Month after" disabled={at === months.length - 1} onClick={() => setPickedKey(months[at + 1].key)}><ChevronRightIcon size={16} /></IconButton>
        </div>
        {c && <span className="bd-against">{`vs ${day(c.start)} – ${day(c.end)}`}</span>}
      </div>
      <div className="bd-stats">
        <StatCard label="Spent" value={money(month.spent)} change={c?.spent} upIsGood={false} trend={history.map((m) => m.spent)} tone="out" {...shared} />
        <StatCard label="Paid" value={money(month.transferIn)} trend={history.map((m) => m.transferIn || 0)} tone="in" {...shared} />
        <StatCard label="Everyday per day" value={money(month.perDay)} change={c?.perDay} upIsGood={false} {...shared} />
        <StatCard label="Biggest day" value={money(month.biggestDay?.amount)} note={month.biggestDay && formatDisplayDate(month.biggestDay.date, true)} {...shared} />
      </div>
      <div className="bd-grid-2">
        <div className="bd-stack-col">
          <PaceLines key={month.key} month={month} previousName={against} currencySymbol={currencySymbol} />
          <CardDays key={`days-${month.key}`} month={month} accountId={card.id} version={version} currencySymbol={currencySymbol} />
        </div>
        <div className="bd-stack-col">
          <MonthBars months={charted} selectedKey={month.key} onSelect={setPickedKey} inKey="transferIn" outKey="spent" inLabel="Paid" outLabel="Spent" currencySymbol={currencySymbol} />
          <CategoryRows key={`categories-${month.key}`} period={month} accountId={card.id} against={against} currencySymbol={currencySymbol} />
        </div>
      </div>
    </section>
  );
}
