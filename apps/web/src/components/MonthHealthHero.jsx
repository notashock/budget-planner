import React from 'react';
import { formatCurrencyWhole, getMonthVerdict, getSpendCaption } from '@budget/engine';
import { ChevronRightIcon } from './Icons.jsx';
import { localTodayIso } from '../utils/localDate.js';
import { RollingAmount } from './motion/RollingAmount.jsx';

// Re-exported for existing imports; the verdict now lives in the engine.
export { getMonthVerdict };

/** Past days drawn in the accent colour, planned days muted; a dot marks today. */
export function Sparkline({ dailyBalances = [], currentDay = null }) {
  const values = dailyBalances.map((d) => Number(d.balance) || 0);
  if (values.length < 2) return null;
  const W = 300, H = 48, P = 3;
  const min = Math.min(...values), max = Math.max(...values);
  const x = (i) => P + (i / (values.length - 1)) * (W - 2 * P);
  const y = (v) => P + (1 - (v - min) / (max - min || 1)) * (H - 2 * P);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const today = currentDay ? Math.min(Math.max(currentDay, 1), values.length) - 1 : values.length - 1;
  return (
    <svg className="mh-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts.join(' ')} className="mh-spark-plan" />
      <polyline points={pts.slice(0, today + 1).join(' ')} className="mh-spark-past" />
      <circle cx={x(today)} cy={y(values[today])} r="3.5" className="mh-spark-dot" />
    </svg>
  );
}

/**
 * The top of the Plan page: one number (safe to spend today, or all that is left while the salary
 * is awaited), one caption line and a sparkline.
 * Tapping it opens Details. `children` (the split of today's money) sit below, in the same card.
 */
export function MonthHealthHero({
  safeVelocity = null,
  safeToSpendPerDay = 0,
  daysLeft = 1,
  month = null,
  lowestBalance = 0,
  safetyFloor = 0,
  verdict: verdictProp = null,
  currencySymbol = '₹',
  dailyBalances = [],
  currentDay = null,
  detailsOpen = false,
  onToggleDetails = null,
  children = null
}) {
  const rate = safeVelocity?.safeVelocityPerDay ?? safeVelocity?.rate ?? safeToSpendPerDay ?? 0;
  const remainingDays = safeVelocity?.daysLeft || daysLeft || 1;
  const paceStatus = safeVelocity?.paceStatus || safeVelocity?.status || '';
  const verdict = verdictProp || getMonthVerdict({ lowestBalance, safetyFloor, paceStatus, safeRate: rate });
  const whole = (v) => formatCurrencyWhole(Math.floor(Math.max(0, v) / 100) * 100, currencySymbol);
  const amount = whole(rate);
  const { label, note } = getSpendCaption(month, localTodayIso(), remainingDays);

  const body = (
    <>
      <span className="mh-value tabular-nums"><RollingAmount value={rate} format={whole} /></span>
      <span className="mh-caption">
        <span className={`mh-dot verdict-${verdict.key}`} aria-hidden="true" />
        {note ? `${label} · ${note}` : label}
      </span>
      <Sparkline dailyBalances={dailyBalances} currentDay={currentDay} />
    </>
  );

  return (
    <section className={`summary-card month-health-hero verdict-${verdict.key}`} aria-label="Month health">
      {onToggleDetails ? (
        <button
          type="button"
          className="mh-hit"
          onClick={onToggleDetails}
          aria-haspopup="dialog"
          aria-expanded={detailsOpen}
          aria-label={`${[`${amount} ${label}`, verdict.label, note].filter(Boolean).join(', ')}. ${detailsOpen ? 'Hide' : 'Show'} details`}
        >
          {body}
          <span className="mh-more" aria-hidden="true"><ChevronRightIcon size={18} /></span>
        </button>
      ) : <div className="mh-hit">{body}</div>}
      {children}
    </section>
  );
}
