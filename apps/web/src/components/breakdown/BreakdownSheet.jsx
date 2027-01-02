import React, { useCallback, useEffect, useState } from 'react';
import { Switcher } from '../ui/Switcher.jsx';
import { formatCurrencyWhole, formatDisplayDate, getChange } from '@budget/engine';
import { api } from '../../api.js';
import { Sheet } from '../ui/Sheet.jsx';
import { Button } from '../ui/Button.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { ChevronLeftIcon, ChevronRightIcon } from '../Icons.jsx';
import {
  BalanceLine, ChartCard, DayBars, FactList, IncomeSplit, MonthBars, PaceLines, RepeatingBills, StatCard, WeekdayBars, monthName
} from './BreakdownCharts.jsx';
import { CategoryRows } from './CategoryRows.jsx';
import { SpendingCalendar } from './SpendingCalendar.jsx';

const VIEWS = [
  { id: 'day', label: 'Day' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' }
];
const CHART_MONTHS = 12;

/**
 * The Details window: how money moved by day, month and year, each next to the period before.
 * The figures come from the server's breakdown of settled entries (engine breakdown.js).
 *
 * plan: what is still to come this month, from the Plan page's simulation.
 * allowance: the Plan page's own meter, shown under Day for that month.
 * isCard: the account is a credit card, so it has payments and an amount owed, not cash.
 * cardPlanned: what is planned on that card in the Plan month and not owed yet.
 * canExplain: the assistant is on, so it can be asked about a month.
 */
export function BreakdownSheet({ isOpen, onClose, ...content }) {
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title="Details" cancelLabel="Close" maxWidth="1080px" className="bd-sheet" dataTestId="breakdown">
      <Breakdown {...content} />
    </Sheet>
  );
}

/** A card's balance is what it owes, so its figures read as an amount owed. */
export function asOwed(data) {
  const owed = (m) => ({
    ...m,
    endBalance: 0 - m.endBalance,
    ...(m.months && { months: m.months.map(owed) }),
    ...(m.comparison?.endBalance && {
      comparison: { ...m.comparison, endBalance: getChange(0 - m.endBalance, 0 - m.comparison.endBalance.previous) }
    })
  });
  return { ...data, months: data.months.map(owed), years: data.years.map(owed) };
}

function Breakdown({ accountId = null, isCard = false, cardPlanned = 0, accountName = null, monthKey, currencySymbol = '₹', plan = null, allowance = null, canExplain = false }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState('month');
  const [pickedMonth, setPickedMonth] = useState(monthKey);
  const [pickedYear, setPickedYear] = useState(null);

  const load = useCallback(() => {
    let live = true;
    setFailed(false);
    api.getBreakdown(accountId)
      .then((d) => { if (live) setData(isCard ? asOwed(d) : d); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [accountId, isCard]);
  useEffect(load, [load]);

  const months = data?.months || [];
  const years = data?.years || [];
  const month = months.find((m) => m.key === pickedMonth) || months[months.length - 1] || null;
  const year = years.find((y) => y.key === pickedYear) || years.find((y) => y.year === month?.year) || years[years.length - 1] || null;
  const isYear = view === 'year';
  const list = isYear ? years : months;
  const index = list.indexOf(isYear ? year : month);
  const pick = (key) => (isYear ? setPickedYear(key) : setPickedMonth(key));
  const isPlanMonth = month ? month.key === monthKey : true;

  const shared = { currencySymbol, isAccount: Boolean(accountId), isCard };
  return (
    <div className="bd">
      <div className="bd-toolbar">
        <Switcher className="bd-tabs" role="tablist" label="Period" value={view} onChange={setView}
          options={VIEWS.map((v) => ({ value: v.id, label: v.label }))} />
        {index >= 0 && (
          <div className="bd-stepper">
            <IconButton label={isYear ? 'Year before' : 'Month before'} disabled={index === 0} onClick={() => pick(list[index - 1].key)}><ChevronLeftIcon size={16} /></IconButton>
            <span aria-live="polite">{isYear ? year.key : monthName(month, true)}</span>
            <IconButton label={isYear ? 'Year after' : 'Month after'} disabled={index === list.length - 1} onClick={() => pick(list[index + 1].key)}><ChevronRightIcon size={16} /></IconButton>
          </div>
        )}
        {index >= 0 && <Against period={isYear ? year : month} isYear={isYear} accountName={accountName} />}
      </div>

      {failed && (
        <div className="card bd-notice" role="alert">
          <span>Could not load your history.</span>
          <Button size="sm" onClick={load}>Retry</Button>
        </div>
      )}
      {!data && !failed && <div className="bd-loading" aria-label="Loading" role="status">{[0, 1, 2, 3].map((i) => <span key={i} />)}</div>}
      {data && !month && <div className="card bd-notice">No entries yet</div>}

      {month && view === 'month' && <MonthView accountId={accountId} month={month} months={months} onSelect={setPickedMonth} plan={isPlanMonth ? plan : null} cardPlanned={isPlanMonth ? cardPlanned : 0} {...shared} />}
      {month && view === 'month' && canExplain && <Insight key={`${month.key}|${accountId}`} month={month} accountId={accountId} />}
      {month && view === 'day' && <DayView month={month} recent={data.recent} accountId={accountId} {...shared} />}
      {year && isYear && <YearView accountId={accountId} year={year} years={years} months={months} onSelect={(key) => { setPickedMonth(key); setView('month'); }} {...shared} />}

      {/* Needs no history, so it shows even when that could not load */}
      {view === 'day' && isPlanMonth && allowance}
    </div>
  );
}

/** One line for the whole window: what every arrow is measured against. */
function Against({ period, isYear, accountName }) {
  const c = period.comparison;
  const text = c
    ? `vs ${isYear ? c.key : `${formatDisplayDate(c.start, false)} – ${formatDisplayDate(c.end, false)}`}${isYear && c.isSameDays ? ', same days' : ''}`
    : null;
  const parts = [accountName, text].filter(Boolean);
  return parts.length > 0 && <span className="bd-against">{parts.join(' · ')}</span>;
}

const nameOf = (key) => monthName({ year: Number(key.slice(0, 4)), month: Number(key.slice(5)) });

/** How far the balance moved from the last close, if there is one; below half a percent it shows the amount. */
function savedChange({ saved, savedFrom }) {
  if (!savedFrom.key) return null;
  const change = getChange(savedFrom.balance + saved, savedFrom.balance);
  return { ...change, pct: change.pct || null };
}

/** The four headline figures, the same for a month and a year. */
function Headline({ period, history, against, currencySymbol, isAccount, isCard, cardPlanned = 0 }) {
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const c = period.comparison;
  const trend = (key) => history.map((p) => p[key]);
  const shared = { against, currencySymbol };
  const from = period.savedFrom?.key;
  const closeName = from && `${period.month ? nameOf(from) : from.slice(0, 4)} close`;
  if (isCard) {
    return (
      <div className="bd-stats">
        <StatCard label="Spent" value={money(period.spent)} change={c?.spent} upIsGood={false} trend={trend('spent')} tone="out" {...shared} />
        <StatCard label="Paid in" value={money(period.moneyIn)} change={c?.moneyIn} trend={trend('moneyIn')} tone="in" {...shared} />
        <StatCard label="Owed" value={money(period.endBalance)} change={c?.endBalance} upIsGood={false} facts={cardPlanned > 0 ? [{ label: 'Planned', value: money(cardPlanned) }] : null} trend={trend('endBalance')} {...shared} />
        {period.month
          ? <StatCard label="Everyday per day" value={money(period.perDay)} change={c?.perDay} upIsGood={false} trend={trend('perDay')} tone="out" {...shared} />
          : <StatCard label="Typical month" value={period.wholeMonths > 0 ? money(period.averageSpent) : '–'} note={period.wholeMonths > 0 ? 'spent' : 'No full month yet'} {...shared} />}
      </div>
    );
  }
  return (
    <div className="bd-stats">
      {isAccount ? (
        <>
          <StatCard label="Money in" value={money(period.moneyIn)} change={c?.moneyIn} trend={trend('moneyIn')} tone="in" {...shared} />
          <StatCard label="Money out" value={money(period.moneyOut)} change={c?.moneyOut} upIsGood={false} trend={trend('moneyOut')} tone="out" {...shared} />
          <StatCard label="Spent" value={money(period.spent)} change={c?.spent} upIsGood={false} trend={trend('spent')} tone="out" {...shared} />
        </>
      ) : (
        <>
          <StatCard label="Income" value={money(period.income)} change={c?.income} trend={trend('income')} tone="in" {...shared} />
          <StatCard label="Spent" value={money(period.spent)} change={c?.spent} upIsGood={false} trend={trend('spent')} tone="out" {...shared} />
          <StatCard
            label="Saved"
            value={money(period.saved)}
            change={savedChange(period)}
            facts={period.projectedSaved != null ? [{ label: 'Projected', value: money(period.projectedSaved) }] : []}
            trend={trend('saved')}
            {...shared}
            against={closeName}
          />
        </>
      )}
      <StatCard label={isAccount ? 'Balance' : 'Net cash'} value={money(period.endBalance)} change={c?.endBalance} trend={trend('endBalance')} {...shared} />
    </div>
  );
}

const balanceName = (isAccount, isCard) => (isCard ? 'Owed' : isAccount ? 'Balance' : 'Net cash');

const barsFor = (isAccount, isCard) => (isCard ? { inKey: 'moneyIn', outKey: 'spent', inLabel: 'Paid in', outLabel: 'Spent' } : isAccount
  ? { inKey: 'moneyIn', outKey: 'moneyOut', inLabel: 'Money in', outLabel: 'Money out' }
  : { inKey: 'income', outKey: 'spent', inLabel: 'Income', outLabel: 'Spent' });

function MonthView({ month, months, onSelect, plan, cardPlanned, accountId, currencySymbol, isAccount, isCard }) {
  const at = months.indexOf(month);
  const history = months.slice(Math.max(0, at - CHART_MONTHS + 1), at + 1);
  // Later months stay in the chart, so stepping back does not take away the way forward
  const end = Math.max(at + 1, Math.min(months.length, CHART_MONTHS));
  const charted = months.slice(-CHART_MONTHS).includes(month) ? months.slice(-CHART_MONTHS) : months.slice(Math.max(0, end - CHART_MONTHS), end);
  const against = month.comparison ? nameOf(month.comparison.key) : null;
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  return (
    <>
      <Headline period={month} history={history} against={against} currencySymbol={currencySymbol} isAccount={isAccount} isCard={isCard} cardPlanned={cardPlanned} />
      <div className="bd-grid-2">
        <MonthBars months={charted} selectedKey={month.key} onSelect={onSelect} currencySymbol={currencySymbol} {...barsFor(isAccount, isCard)} />
        <PaceLines key={month.key} month={month} previousName={against} currencySymbol={currencySymbol} />
        <CategoryRows key={`${month.key}|${accountId}`} period={month} accountId={accountId} against={against} currencySymbol={currencySymbol} />
        <div className="bd-stack-col">
          {!isCard && <IncomeSplit period={month} against={against} currencySymbol={currencySymbol} />}
          <RepeatingBills bills={month.repeating || []} currencySymbol={currencySymbol} />
          {isAccount && !isCard && (
            <FactList
              title="Cashflow"
              facts={[
                { label: 'In minus out', value: money(month.moneyIn - month.moneyOut), isBad: month.moneyIn < month.moneyOut },
                { label: 'Transfers in', value: money(month.transferIn || 0) },
                { label: 'Transfers out', value: money(month.transferOut || 0) }
              ]}
            />
          )}
          <FactList title="Suggested for next month" facts={[month.suggestedEveryday && { label: 'Everyday spending', value: money(month.suggestedEveryday) }]} />
          {plan && (
            <FactList
              title={plan.isCycle ? 'Until the next salary' : 'Rest of this month'}
              facts={[
                { label: 'Still to pay', value: money(plan.billsLeft) },
                // How far these go is not known while the salary is awaited
                !plan.isWaiting && { label: 'Lowest balance', value: money(plan.lowestBalance), note: plan.lowestDate ? formatDisplayDate(plan.lowestDate, false) : null, isBad: plan.lowestBalance < plan.safetyFloor },
                !plan.isWaiting && { label: plan.isCycle ? 'Balance before salary' : 'Month-end balance', value: money(plan.endBalance) }
              ]}
            />
          )}
        </div>
      </div>
    </>
  );
}

/** The assistant's words on a month, asked for with a tap: each answer is a call to it. */
function Insight({ month, accountId }) {
  const [state, setState] = useState('idle');
  const [text, setText] = useState('');
  const ask = () => {
    setState('loading');
    api.getMonthEndReview(month.year, month.month, accountId)
      .then((r) => { setText(r?.aiExplanation || 'No insight'); setState('done'); })
      .catch(() => setState('failed'));
  };
  if (state === 'done') return <ChartCard title="Assistant's insight"><p className="bd-insight">{text}</p></ChartCard>;
  return (
    <div className="bd-ask">
      <Button onClick={ask} disabled={state === 'loading'}>{state === 'failed' ? 'Try again' : "Assistant's insight"}</Button>
      {state === 'failed' && <span role="alert">Could not load.</span>}
    </div>
  );
}

function DayView({ month, recent, accountId, currencySymbol }) {
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const c = month.comparison;
  const against = c ? nameOf(c.key) : null;
  const shared = { against, currencySymbol, upIsGood: false };
  return (
    <>
      <div className="bd-stats">
        {month.isRunning ? (
          <>
            <StatCard label="Today" value={money(recent.today)} note="everyday" {...shared} />
            <StatCard label="Last 7 days" value={money(recent.last7)} change={recent.last7Change} {...shared} against="the 7 days before" note={recent.last7Change ? '7 days before' : null} />
          </>
        ) : (
          <>
            <StatCard label="Everyday spending" value={money(month.everyday)} change={c?.everyday} {...shared} />
            <StatCard label="Biggest day" value={money(month.biggestDay?.amount || 0)} note={month.biggestDay ? formatDisplayDate(month.biggestDay.date, true) : null} {...shared} />
          </>
        )}
        <StatCard label="Everyday per day" value={money(month.perDay)} change={c?.perDay} {...shared} />
        <StatCard label="No-spend days" value={month.noSpendDays} change={c?.noSpendDays} {...shared} upIsGood isMoney={false} />
      </div>
      <SpendingCalendar key={`calendar-${month.key}`} month={month} accountId={accountId} currencySymbol={currencySymbol} />
      <div className="bd-grid-wide">
        <DayBars key={month.key} month={month} currencySymbol={currencySymbol} />
        <WeekdayBars weekdays={month.weekdays} currencySymbol={currencySymbol} />
      </div>
    </>
  );
}

function YearView({ year, years, months, onSelect, accountId, currencySymbol, isAccount, isCard }) {
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const against = year.comparison?.key || null;
  const known = new Set(months.map((m) => m.key));
  return (
    <>
      <Headline period={year} history={years.filter((y) => y.year <= year.year)} against={against} currencySymbol={currencySymbol} isAccount={isAccount} isCard={isCard} />
      <div className="bd-grid-2">
        <MonthBars
          months={year.months}
          selectedKey={null}
          onSelect={(key) => { if (known.has(key)) onSelect(key); }}
          currencySymbol={currencySymbol}
          {...barsFor(isAccount, isCard)}
        />
        <BalanceLine title={balanceName(isAccount, isCard)} months={year.months} currencySymbol={currencySymbol} />
        <CategoryRows key={`${year.key}|${accountId}`} period={year} accountId={accountId} against={against} currencySymbol={currencySymbol} />
        <div className="bd-stack-col">
          {!isCard && <IncomeSplit period={year} against={against} currencySymbol={currencySymbol} />}
          <FactList
            title="Typical month"
            facts={year.wholeMonths > 0 ? [
              !isCard && { label: 'Spent', value: money(year.averageSpent) },
              !isAccount && { label: 'Left over', value: money(year.averageSaved) },
              !isAccount && year.bestMonth && { label: 'Most left over', value: nameOf(year.bestMonth) },
              year.costliestMonth && { label: 'Spent the most', value: nameOf(year.costliestMonth) }
            ] : []}
          />
        </div>
      </div>
      <MonthTable year={year} currencySymbol={currencySymbol} bars={barsFor(isAccount, isCard)} isAccount={isAccount} isCard={isCard} />
    </>
  );
}

/** The year's charts as numbers. */
function MonthTable({ year, currencySymbol, bars, isAccount, isCard }) {
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  return (
    <div className="card bd-card bd-table-wrap">
      <table className="bd-table">
        <caption className="sr-only">{`Each month of ${year.key}`}</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">{bars.inLabel}</th>
            <th scope="col">{bars.outLabel}</th>
            {!isAccount && <th scope="col">Saved</th>}
            <th scope="col">{balanceName(isAccount, isCard)}</th>
          </tr>
        </thead>
        <tbody>
          {[...year.months].reverse().map((m) => (
            <tr key={m.key}>
              <th scope="row">{monthName(m)}</th>
              <td>{money(m[bars.inKey])}</td>
              <td>{money(m[bars.outKey])}</td>
              {!isAccount && <td className={m.saved < 0 ? 'is-bad' : ''}>{money(m.saved)}</td>}
              <td>{money(m.endBalance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
