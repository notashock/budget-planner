import React from 'react';
import { formatCurrencyWhole, buildCashAllocation } from '@budget/engine';
import { ChevronRightIcon } from './Icons.jsx';

/** Whole rupees rounded down, so the bar never promises more money than there is. */
const formatCurrency = (minor, symbol) => formatCurrencyWhole(Math.floor(minor / 100) * 100, symbol);

const SEGMENT_META = {
  committed: { label: 'Upcoming bills', className: 'alloc-committed' },
  held: { label: 'Held for others', className: 'alloc-held' },
  cards: { label: 'Owed on cards', className: 'alloc-cards' },
  planned: { label: 'Planned on cards', className: 'alloc-planned' },
  savings: { label: 'Savings', className: 'alloc-goals' },
  free: { label: 'Free to spend', className: 'alloc-free' },
  shortfall: { label: 'Shortfall', className: 'alloc-shortfall' }
};

/**
 * Thin segmented bar: where today's balance is already promised.
 * Bills → savings → free surplus, plus a shortfall part when bills and
 * savings exceed the balance. Identity is carried by the legend (name + amount)
 * and a 2px surface gap between parts, so the bar never relies on colour alone.
 * `cardPlanned` is listed after what is owed on cards, but is not in the bar: it is not owed yet (ADR 0111).
 * Savings are the month's and this month's goal shares; `savingsFor` lists what they are for (ADR 0108).
 */
export function CashAllocationBar({
  todayBalance = 0,
  committedUpcomingItems = 0,
  safetyFloor = 0,
  goalReserve = 0,
  heldReserve = 0,
  cardReserve = 0,
  cardPlanned = 0,
  savingsFor = null,
  freeSurplus,
  currencySymbol = '₹',
  onOpenWealth = null
}) {
  const alloc = buildCashAllocation({ todayBalance, committedUpcomingItems, safetyFloor, goalReserve, heldReserve, cardReserve, freeSurplus });

  if (alloc.total <= 0) {
    return null;
  }

  const savings = alloc.floorReserve + alloc.goalSavings;
  const segments = alloc.segments.filter((s) => s.key !== 'goals' && s.key !== 'floor');
  if (savings > 0) {
    const before = segments.filter((s) => ['committed', 'held', 'cards'].includes(s.key)).length;
    segments.splice(before, 0, { key: 'savings', amount: savings, lines: savingsFor });
  }
  if (cardPlanned > 0) {
    const before = segments.filter((s) => ['committed', 'held', 'cards'].includes(s.key)).length;
    segments.splice(before, 0, { key: 'planned', amount: cardPlanned, isOutside: true });
  }
  const parts = segments.map((s) => ({
    ...s,
    ...SEGMENT_META[s.key],
    share: s.amount / alloc.total
  }));

  return (
    <SplitBar
      title="After today's bills"
      name="Today's balance split"
      total={Math.max(0, todayBalance)}
      parts={parts}
      currencySymbol={currencySymbol}
      onOpen={onOpenWealth}
      openLabel="Open Wealth"
    />
  );
}

/** An amount as a bar of its parts, each named with its amount below: parts are { key, label, className, amount, share, lines?, isOutside? }; one outside is only listed. */
export function SplitBar({ title, name = title, total, parts, currencySymbol, onOpen = null, openLabel = undefined }) {
  const inBar = parts.filter((p) => !p.isOutside);
  const summary = inBar
    .map((p) => `${p.label} ${formatCurrency(p.amount, currencySymbol)} (${Math.round(p.share * 100)}%)`)
    .join(', ');

  return (
    <div className="alloc">
      {onOpen && <button type="button" className="alloc-hit" onClick={onOpen} aria-label={openLabel} />}
      <div className="alloc-head">
        <span className="alloc-title">{title}</span>
        <span className="alloc-total tabular-nums">
          {formatCurrency(total, currencySymbol)}
          {onOpen && <ChevronRightIcon size={16} />}
        </span>
      </div>

      <div className="alloc-bar" role="img" aria-label={`${name}: ${summary}`}>
        {inBar.map((p) => (
          <div
            key={p.key}
            className={`alloc-seg ${p.className}`}
            style={{ flexGrow: p.amount }}
            title={`${p.label}: ${formatCurrency(p.amount, currencySymbol)} (${Math.round(p.share * 100)}%)`}
          />
        ))}
      </div>

      <ul className="alloc-legend">
        {parts.map((p) => (
          <li key={p.key} className={`alloc-legend-item${p.lines?.length ? ' alloc-legend-wide' : ''}`}>
            <span className={`alloc-swatch ${p.className}`} aria-hidden="true" />
            <span className="alloc-legend-label">{p.label}</span>
            <span className="alloc-legend-value tabular-nums">{formatCurrency(p.amount, currencySymbol)}</span>
            {p.lines?.length > 0 && (
              <ul className="alloc-lines">
                {p.lines.map((line) => (
                  <li key={line.key}>
                    <span>{line.label}{line.remaining > 0 && ` (${formatCurrency(line.remaining, currencySymbol)} remaining)`}</span>
                    <span className="alloc-legend-value tabular-nums">{formatCurrency(line.amount, currencySymbol)}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
