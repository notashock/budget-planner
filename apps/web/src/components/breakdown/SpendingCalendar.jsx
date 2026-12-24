import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatCurrency, formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { api } from '../../api.js';
import { Button } from '../ui/Button.jsx';
import { formatChartTick } from '../chartGeometry.js';
import { ChartCard, WEEKDAYS, addDays, monthName } from './BreakdownCharts.jsx';

const LEVELS = 4;
const STEPS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** 0 for a day without spending, then 1 to 4 by rank, so one rent day does not wash out the rest. */
export function shadeLevels(totals) {
  const spent = totals.filter((v) => v > 0);
  return totals.map((v) => (v > 0 ? Math.ceil((LEVELS * spent.filter((o) => o <= v).length) / spent.length) : 0));
}

/** The month as a calendar shaded by each day's spending. A tap lists that day's entries. */
export function SpendingCalendar({ month, accountId = null, currencySymbol }) {
  const totals = month.everydayByDay.map((v, i) => v + month.billsByDay[i]);
  const levels = shadeLevels(totals);
  const [picked, setPicked] = useState(month.isRunning ? totals.length - 1 : totals.indexOf(Math.max(...totals)));
  const [entries, setEntries] = useState(null);
  const [failed, setFailed] = useState(false);
  const cells = useRef([]);

  const load = useCallback(() => {
    let live = true;
    setFailed(false);
    api.getBreakdownEntries(month.year, month.month, accountId)
      .then((list) => { if (live) setEntries(list); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [month.year, month.month, accountId]);
  useEffect(load, [load]);

  const dates = Array.from({ length: month.lengthDays }, (_, i) => addDays(month.start, i));
  const lead = (new Date(`${month.start}T00:00:00Z`).getUTCDay() + 6) % 7;
  const crossesMonths = dates[0].slice(0, 7) !== dates[dates.length - 1].slice(0, 7);
  const onKeyDown = (e) => {
    const to = picked + STEPS[e.key];
    if (!(to >= 0 && to < totals.length)) return;
    e.preventDefault();
    setPicked(to);
    cells.current[to]?.focus();
  };

  const day = dates[picked];
  const ofDay = entries?.filter((t) => t.date === day);
  return (
    <ChartCard
      title="Spending calendar"
      className="bd-calendar"
      meta={(
        <span className="bd-scale" aria-hidden="true">
          Less{Array.from({ length: LEVELS }, (_, i) => <span key={i} className={`bd-swatch bd-level-${i + 1}`} />)}More
        </span>
      )}
    >
      <div className="bd-calendar-body">
        <div>
          <div className="bd-month bd-month-head" aria-hidden="true">{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
          <div className="bd-month" role="group" aria-label={monthName(month, true)} onKeyDown={onKeyDown}>
            {dates.map((date, i) => {
              const number = Number(date.slice(8));
              const label = crossesMonths && (i === 0 || number === 1) ? formatDisplayDate(date, false) : number;
              const place = i === 0 ? { gridColumnStart: lead + 1 } : undefined;
              if (i >= totals.length) return <span key={date} className="bd-date is-ahead" style={place}>{label}</span>;
              const isToday = month.isRunning && i === totals.length - 1;
              return (
                <button
                  key={date}
                  ref={(el) => { cells.current[i] = el; }}
                  type="button"
                  className={`bd-date bd-level-${levels[i]} ${isToday ? 'is-today' : ''}`}
                  style={place}
                  tabIndex={i === picked ? 0 : -1}
                  aria-pressed={i === picked}
                  aria-current={isToday ? 'date' : undefined}
                  aria-label={`${formatDisplayDate(date, true)}: ${formatCurrencyWhole(totals[i], currencySymbol)}`}
                  onClick={() => setPicked(i)}
                >
                  {label}
                  {totals[i] > 0 && <span className="bd-date-amount tabular-nums">{formatChartTick(totals[i], '')}</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="bd-day" aria-live="polite">
          <div className="bd-day-head">
            <span>{formatDisplayDate(day, true)}</span>
            <strong className="tabular-nums">{formatCurrencyWhole(totals[picked], currencySymbol)}</strong>
          </div>
          {failed && (
            <div className="bd-day-note" role="alert">
              Could not load entries.
              <Button size="sm" onClick={load}>Retry</Button>
            </div>
          )}
          {!failed && ofDay?.length === 0 && <div className="bd-day-note">No entries</div>}
          {!failed && ofDay?.length > 0 && (
            <ul className="bd-entries">
              {ofDay.map((t) => (
                <li key={t.id}>
                  <span className="bd-entry-name">
                    {t.name}
                    {t.category !== t.name && <small>{t.category}</small>}
                  </span>
                  <span className={`bd-entry-amount tabular-nums ${t.amount > 0 && !t.isMove ? 'is-in' : ''}`}>
                    {t.amount > 0 && !t.isMove ? '+' : ''}{formatCurrency(Math.abs(t.amount), currencySymbol)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </ChartCard>
  );
}
