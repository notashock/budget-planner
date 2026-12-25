import React, { useState } from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { formatChartTick, niceTicks } from '../chartGeometry.js';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthName = (m, withYear = false) => `${SHORT_MONTHS[m.month - 1]}${withYear ? ` ${m.year}` : ''}`;
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** A solid card: title, the figures being pointed at, then the plot. */
export function ChartCard({ title, meta = null, className = '', children }) {
  return (
    <section className={['card', 'bd-card', className].filter(Boolean).join(' ')} aria-label={title}>
      <div className="bd-card-head">
        <h3 className="bd-card-title">{title}</h3>
        {meta && <div className="bd-card-meta tabular-nums">{meta}</div>}
      </div>
      {children}
    </section>
  );
}

/** Swatch, name and value: the legend and the readout in one. */
export function Key({ tone, label, value = null }) {
  return (
    <span className="bd-key">
      <span className={`bd-swatch bd-fill-${tone}`} aria-hidden="true" />
      {label}
      {value !== null && <strong>{value}</strong>}
    </span>
  );
}

/** Which way a figure moved, and whether that is good news. Direction is an arrow and a word, not only a colour. */
export function Delta({ change, upIsGood = true, currencySymbol = '₹', isMoney = true, against = 'before' }) {
  if (!change) return null;
  const { diff, pct } = change;
  if (diff === 0 || pct === 0) return <span className="bd-delta" aria-label={`Same as ${against}`}>Same</span>;
  const up = diff > 0;
  const size = isMoney && pct !== null && Math.abs(pct) < 1000
    ? `${Math.abs(pct)}%`
    : isMoney ? formatCurrencyWhole(Math.abs(diff), currencySymbol) : String(Math.abs(diff));
  return (
    <span
      className={`bd-delta ${up === upIsGood ? 'is-good' : 'is-bad'}`}
      aria-label={`${size} ${up ? 'more' : 'less'} than ${against}`}
    >
      <span aria-hidden="true">{up ? '▲' : '▼'}</span>{size}
    </span>
  );
}

/** The last few periods as a line, the current one marked. */
export function Trend({ values, tone = 'brand' }) {
  if (values.length < 2) return null;
  const W = 100, H = 28, P = 3;
  const min = Math.min(...values), max = Math.max(...values);
  const x = (i) => P + (i / (values.length - 1)) * (W - 2 * P);
  const y = (v) => (max === min ? H / 2 : P + (1 - (v - min) / (max - min)) * (H - 2 * P));
  const last = values.length - 1;
  return (
    <div className="bd-trend" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
      </svg>
      <span className={`bd-trend-dot bd-fill-${tone}`} style={{ left: `${x(last)}%`, top: `${(y(values[last]) / H) * 100}%` }} />
    </div>
  );
}

/** A headline figure: its change at the top right, the amount it is measured against under it. */
export function StatCard({ label, value, note = null, trend = null, tone, ...delta }) {
  const { change, currencySymbol, isMoney = true } = delta;
  const before = change ? `vs ${isMoney ? formatCurrencyWhole(change.previous, currencySymbol) : change.previous}` : null;
  return (
    <div className="card bd-stat">
      <span className="bd-stat-head">
        <span className="bd-stat-label">{label}</span>
        <Delta {...delta} />
      </span>
      <span className="bd-stat-value">{value}</span>
      <span className="bd-stat-foot">
        {before && <span>{before}</span>}
        {note && <span>{note}</span>}
      </span>
      {trend && <Trend values={trend} tone={tone} />}
    </div>
  );
}

/** Round grid lines with their amounts; `children` are drawn in the plot. */
function Plot({ min = 0, max, currencySymbol, height = 170, children, ...rest }) {
  const ticks = niceTicks(Math.min(0, min), Math.max(max, 100), 3);
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const pct = (v) => ((v - lo) / (hi - lo)) * 100;
  return (
    <div className="bd-plot" style={{ height }} {...rest}>
      {ticks.map((t) => (
        <div key={t} className={`bd-grid ${t === 0 ? 'is-zero' : ''}`} style={{ bottom: `${pct(t)}%` }}>
          <span>{formatChartTick(t, currencySymbol)}</span>
        </div>
      ))}
      <div className="bd-plot-area">{children(pct)}</div>
    </div>
  );
}

/** Money in and out side by side for each month. A tap opens that month. */
export function MonthBars({ months, inKey, outKey, inLabel, outLabel, selectedKey, onSelect, currencySymbol }) {
  const [hovered, setHovered] = useState(null);
  const shown = months.find((m) => m.key === (hovered || selectedKey)) || months[months.length - 1];
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const max = Math.max(...months.flatMap((m) => [m[inKey], m[outKey]]));
  return (
    <ChartCard
      title={`${inLabel} and ${outLabel.toLowerCase()}`}
      meta={<>
        <span>{monthName(shown)}</span>
        <Key tone="in" label={inLabel} value={money(shown[inKey])} />
        <Key tone="out" label={outLabel} value={money(shown[outKey])} />
      </>}
    >
      <Plot max={max} currencySymbol={currencySymbol}>
        {(pct) => (
          <div className="bd-cols">
            {months.map((m) => (
              <button
                key={m.key}
                type="button"
                className={`bd-col ${m.key === selectedKey ? 'is-selected' : ''}`}
                aria-pressed={m.key === selectedKey}
                aria-label={`${monthName(m, true)}: ${inLabel} ${money(m[inKey])}, ${outLabel.toLowerCase()} ${money(m[outKey])}`}
                onClick={() => onSelect(m.key)}
                onPointerEnter={() => setHovered(m.key)}
                onPointerLeave={() => setHovered(null)}
              >
                <span className="bd-bar bd-fill-in" style={{ height: `${pct(Math.max(0, m[inKey]))}%` }} />
                <span className="bd-bar bd-fill-out" style={{ height: `${pct(Math.max(0, m[outKey]))}%` }} />
                <span className="bd-col-label">{monthName(m)}</span>
              </button>
            ))}
          </div>
        )}
      </Plot>
    </ChartCard>
  );
}

/** Everyday spending and bills for each day of the month, with the everyday average as a line. */
export function DayBars({ month, currencySymbol }) {
  const [hovered, setHovered] = useState(null);
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const days = month.everydayByDay.map((everyday, i) => ({ everyday: Math.max(0, everyday), bills: Math.max(0, month.billsByDay[i]) }));
  const at = hovered !== null ? days[hovered] : null;
  const labels = new Set([0, 7, 14, 21, month.lengthDays - 1]);
  return (
    <ChartCard
      title="Spending by day"
      meta={<>
        {at && <span>{formatDisplayDate(addDays(month.start, hovered), true)}</span>}
        <Key tone="out" label="Everyday" value={at && money(at.everyday)} />
        <Key tone="bill" label="Bills" value={at && money(at.bills)} />
        {!at && month.biggestDay && <span>Everyday high {money(month.biggestDay.amount)} · {formatDisplayDate(month.biggestDay.date, false)}</span>}
      </>}
    >
      <Plot max={Math.max(...days.map((d) => d.everyday + d.bills))} currencySymbol={currencySymbol}>
        {(pct) => (
          <>
            <div className="bd-cols is-days" onPointerLeave={() => setHovered(null)}>
              {Array.from({ length: month.lengthDays }, (_, i) => (
                <div
                  key={i}
                  className={`bd-col ${hovered === i ? 'is-hovered' : ''}`}
                  onPointerEnter={() => setHovered(i < days.length ? i : null)}
                  onPointerDown={() => setHovered(i < days.length ? i : null)}
                >
                  {days[i] && (
                    <span className="bd-stack" style={{ height: `${pct(days[i].everyday + days[i].bills)}%` }}>
                      {days[i].bills > 0 && <span className="bd-fill-bill" style={{ flexGrow: days[i].bills }} />}
                      {days[i].everyday > 0 && <span className="bd-fill-out" style={{ flexGrow: days[i].everyday }} />}
                    </span>
                  )}
                  {labels.has(i) && <span className="bd-col-label">{Number(addDays(month.start, i).slice(8))}</span>}
                </div>
              ))}
            </div>
            {month.perDay > 0 && <div className="bd-average" style={{ bottom: `${pct(month.perDay)}%` }} aria-hidden="true" />}
          </>
        )}
      </Plot>
      <p className="sr-only">
        {`${money(month.perDay)} a day on average.`}
        {month.biggestDay ? ` Most on ${formatDisplayDate(month.biggestDay.date, true)}: ${money(month.biggestDay.amount)}.` : ''}
      </p>
    </ChartCard>
  );
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The average of each weekday; the dearest one stands out. */
export function WeekdayBars({ weekdays, currencySymbol }) {
  const max = Math.max(...weekdays.map((v) => v || 0));
  if (max <= 0) return null;
  return (
    <ChartCard title="Average by weekday">
      <div className="bd-weekdays">
        {weekdays.map((v, i) => (
          <div key={WEEKDAYS[i]} className={`bd-weekday ${v === max ? 'is-top' : ''}`}>
            <span className="bd-weekday-value tabular-nums">{v === null ? '–' : formatChartTick(Math.max(0, v), currencySymbol)}</span>
            <span className="bd-weekday-track"><span style={{ height: `${(Math.max(0, v || 0) / max) * 100}%` }} /></span>
            <span className="bd-weekday-label">{WEEKDAYS[i]}</span>
          </div>
        ))}
      </div>
    </ChartCard>
  );
}

const runningTotal = (values) => {
  let total = 0;
  return values.map((v) => { total += v; return total; });
};

/** One or two lines over the same steps, read by pointing at a step. */
function Lines({ series, count, currencySymbol, onPoint, pointed, startLabel, endLabel, label }) {
  const all = series.flatMap((s) => s.values);
  const x = (i) => (count > 1 ? (i / (count - 1)) * 100 : 50);
  const pointAt = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    onPoint(Math.max(0, Math.min(count - 1, Math.round(((e.clientX - box.left) / box.width) * (count - 1)))));
  };
  return (
    <Plot min={Math.min(...all)} max={Math.max(...all)} currencySymbol={currencySymbol} role="img" aria-label={label}>
      {(pct) => (
        <div className="bd-lines" onPointerMove={pointAt} onPointerDown={pointAt} onPointerLeave={() => onPoint(null)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {series.map((s) => (
              <polyline key={s.tone} className={`bd-line bd-line-${s.tone}`} points={s.values.map((v, i) => `${x(i)},${100 - pct(v)}`).join(' ')} />
            ))}
          </svg>
          {pointed !== null && <span className="bd-crosshair" style={{ left: `${x(pointed)}%` }} />}
          {series.map((s) => {
            const i = pointed !== null ? pointed : s.values.length - 1;
            return s.values[i] === undefined || (pointed === null && s.tone === 'before') ? null : (
              <span key={s.tone} className={`bd-point bd-fill-${s.tone}`} style={{ left: `${x(i)}%`, bottom: `${pct(s.values[i])}%` }} />
            );
          })}
          <span className="bd-axis-label is-start">{startLabel}</span>
          <span className="bd-axis-label is-end">{endLabel}</span>
        </div>
      )}
    </Plot>
  );
}

/** This month's spending adding up, over the month before. */
export function PaceLines({ month, previousName, currencySymbol }) {
  const [pointed, setPointed] = useState(null);
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const now = runningTotal(month.everydayByDay.map((v, i) => v + month.billsByDay[i]));
  const before = month.comparison ? runningTotal(month.comparison.spentByDay) : null;
  const day = pointed ?? now.length - 1;
  const series = [before && { tone: 'before', values: before }, { tone: 'out', values: now }].filter(Boolean);
  return (
    <ChartCard
      title="Spending so far"
      meta={<>
        <span>Day {day + 1}</span>
        <Key tone="out" label={monthName(month)} value={now[day] === undefined ? '–' : money(now[day])} />
        {before && <Key tone="before" label={previousName} value={money(before[Math.min(day, before.length - 1)])} />}
      </>}
    >
      <Lines
        series={series}
        count={Math.max(month.lengthDays, before?.length || 0)}
        currencySymbol={currencySymbol}
        pointed={pointed}
        onPoint={setPointed}
        startLabel="Day 1"
        endLabel={`Day ${Math.max(month.lengthDays, before?.length || 0)}`}
        label={`${money(now[now.length - 1])} spent by day ${now.length}${before ? `, against ${money(before[Math.min(now.length, before.length) - 1])} in ${previousName}` : ''}`}
      />
    </ChartCard>
  );
}

/** Net worth (or one account's balance) at the end of each month. */
export function BalanceLine({ title, months, currencySymbol }) {
  const [pointed, setPointed] = useState(null);
  if (months.length < 2) return null;
  const values = months.map((m) => m.endBalance);
  const at = months[pointed ?? months.length - 1];
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  return (
    <ChartCard title={title} meta={<><span>{monthName(at, true)}</span><strong>{money(at.endBalance)}</strong></>}>
      <Lines
        series={[{ tone: 'brand', values }]}
        count={values.length}
        currencySymbol={currencySymbol}
        pointed={pointed}
        onPoint={setPointed}
        startLabel={monthName(months[0])}
        endLabel={monthName(months[months.length - 1])}
        label={`${title} went from ${money(values[0])} in ${monthName(months[0], true)} to ${money(values[values.length - 1])} in ${monthName(months[months.length - 1], true)}`}
      />
    </ChartCard>
  );
}

/** Categories largest first. The mark on each bar is where it stood before. */
export function CategoryRows({ categories, against, currencySymbol }) {
  const max = Math.max(0, ...categories.flatMap((c) => [c.amount, c.previous || 0]));
  if (max <= 0) return null;
  const compared = categories.some((c) => c.previous !== null);
  const share = (v) => `${(Math.max(0, v) / max) * 100}%`;
  const total = categories.reduce((s, c) => s + Math.max(0, c.amount), 0);
  return (
    <ChartCard title="Categories" meta={compared && <span className="bd-key"><span className="bd-mark-key" aria-hidden="true" />{against}</span>}>
      <ul className="bd-rows">
        {categories.map((c) => (
          <li key={c.name} className="bd-row">
            <span className="bd-row-name">
              {c.name}
              {c.count > 0 && <small>{`${c.count} ${c.count === 1 ? 'entry' : 'entries'} · ${Math.round((Math.max(0, c.amount) / total) * 100)}%`}</small>}
            </span>
            <span className="bd-row-value tabular-nums">{formatCurrencyWhole(c.amount, currencySymbol)}</span>
            <span className="bd-row-track" aria-hidden="true">
              <span className="bd-fill-out" style={{ width: share(c.amount) }} />
              {c.previous > 0 && <i style={{ left: share(c.previous) }} />}
            </span>
            {c.previous !== null && (
              <Delta
                change={{ diff: c.amount - c.previous, pct: c.previous > 0 ? Math.round(((c.amount - c.previous) / c.previous) * 100) : null }}
                upIsGood={false}
                against={against}
                currencySymbol={currencySymbol}
              />
            )}
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

/** Where the period's income went, as one bar. */
export function IncomeSplit({ period, against, currencySymbol }) {
  const left = period.income - period.spent - period.invested;
  const change = period.comparison;
  const parts = [
    { tone: 'bill', label: 'Bills', amount: period.bills, change: change?.bills, upIsGood: false },
    { tone: 'out', label: 'Everyday', amount: period.everyday, change: change?.everyday, upIsGood: false },
    { tone: 'in', label: 'Invested', amount: period.invested, change: change?.invested, upIsGood: true },
    { tone: 'left', label: 'Left over', amount: left }
  ].filter((p) => p.amount > 0);
  if (parts.length === 0) return null;
  const total = parts.reduce((s, p) => s + p.amount, 0);
  const share = (p) => Math.round((p.amount / total) * 100);
  return (
    <ChartCard title={left > 0 ? 'Where income went' : 'Where money went'}>
      <div className="bd-split" aria-hidden="true">
        {parts.map((p) => <span key={p.label} className={`bd-fill-${p.tone}`} style={{ flexGrow: p.amount }} />)}
      </div>
      <ul className="bd-list">
        {parts.map((p) => (
          <li key={p.label}>
            <Key tone={p.tone} label={p.label} />
            <span className="bd-list-share tabular-nums">{share(p)}%</span>
            <span className="bd-list-value tabular-nums">{formatCurrencyWhole(p.amount, currencySymbol)}</span>
            <span className="bd-list-delta"><Delta change={p.change} upIsGood={p.upIsGood} against={against} currencySymbol={currencySymbol} /></span>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

/** The bills that come every month, in date order, with what the fixed and the variable ones add up to. */
export function RepeatingBills({ bills, currencySymbol }) {
  if (bills.length === 0) return null;
  const money = (v) => formatCurrencyWhole(v, currencySymbol);
  const total = (list) => money(list.reduce((s, b) => s + b.amount, 0));
  const fixed = bills.filter((b) => b.isFixed), variable = bills.filter((b) => !b.isFixed);
  return (
    <ChartCard
      title="Repeating bills"
      meta={<>
        {fixed.length > 0 && <span>Fixed <strong>{total(fixed)}</strong></span>}
        {variable.length > 0 && <span>Variable <strong>{total(variable)}</strong></span>}
      </>}
    >
      <ul className="bd-bills">
        {bills.map((b, i) => (
          <li key={`${b.date}-${b.name}-${i}`}>
            <span className="bd-row-name">{b.name}<small>{`${formatDisplayDate(b.date, false)} · ${b.isFixed ? 'Fixed' : 'Variable'}`}</small></span>
            <span className="bd-row-value tabular-nums">{money(b.amount)}</span>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

/** Plain name and value rows. */
export function FactList({ title, facts }) {
  const shown = facts.filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <ChartCard title={title}>
      <dl className="bd-facts">
        {shown.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd className={`tabular-nums ${f.isBad ? 'is-bad' : ''}`}>
              {f.value}
              {f.note && <small>{f.note}</small>}
            </dd>
          </div>
        ))}
      </dl>
    </ChartCard>
  );
}
