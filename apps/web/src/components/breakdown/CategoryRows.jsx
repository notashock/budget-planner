import React, { useState } from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { api } from '../../api.js';
import { Button } from '../ui/Button.jsx';
import { ChevronDownIcon } from '../Icons.jsx';
import { Fold } from '../motion/Fold.jsx';
import { ChartCard, Delta, EntryRows } from './BreakdownCharts.jsx';

const FIRST_ENTRIES = 10;

const sizeOf = (v) => Math.max(0, v || 0);

/** Each category with its share of the period's spending now and in the period before, in whole percents. */
function withShares(categories) {
  const total = categories.reduce((s, c) => s + sizeOf(c.amount), 0);
  const before = categories.reduce((s, c) => s + sizeOf(c.previous), 0);
  const percent = (v, of) => (of > 0 ? Math.round((sizeOf(v) / of) * 100) : 0);
  return categories.map((c) => {
    const share = percent(c.amount, total);
    const previousShare = before > 0 && c.previous !== null ? percent(c.previous, before) : null;
    const diff = previousShare === null ? null : share - previousShare;
    return { ...c, share, previousShare, change: diff === null ? null : { diff, pct: diff } };
  });
}

/**
 * A month's or a year's categories, largest first, each with how its share of spending moved.
 * The mark on each bar is its share before.
 * A tap on one lists its entries. Give it a key for each period, so the entries go with the figures.
 */
export function CategoryRows({ period, against, accountId = null, currencySymbol }) {
  const categories = withShares(period.categories);
  const [openName, setOpenName] = useState(null);
  const [entries, setEntries] = useState(null);
  const [failed, setFailed] = useState(false);
  const max = Math.max(0, ...categories.flatMap((c) => [c.share, c.previousShare || 0]));
  if (max <= 0) return null;

  const load = () => {
    setFailed(false);
    api.getBreakdownEntries(period.year, period.month ?? null, accountId).then(setEntries).catch(() => setFailed(true));
  };
  const toggle = (name) => {
    if (openName !== name && !entries) load();
    setOpenName(openName === name ? null : name);
  };

  const compared = categories.some((c) => c.change);
  const width = (share) => `${(share / max) * 100}%`;
  const named = new Set(categories.filter((c) => !c.isRest).map((c) => c.name));
  const entriesOf = (c) => entries.filter((t) => t.isSpend && (c.isRest ? !named.has(t.category) : t.category === c.name)).reverse();

  return (
    <ChartCard title="Categories" meta={compared && <span className="bd-key"><span className="bd-mark-key" aria-hidden="true" />{against}</span>}>
      <ul className="bd-rows">
        {categories.map((c) => {
          const isOpen = openName === c.name;
          // It unfolds once there is something in it, so it opens at its full height
          const isLoading = isOpen && !failed && !entries;
          const Row = c.count > 0 ? 'button' : 'div';
          return (
            <li key={c.name} className="bd-category">
              <Row className="bd-row" {...(c.count > 0 && { type: 'button', 'aria-expanded': isOpen, onClick: () => toggle(c.name) })}>
                <span className="bd-row-name">
                  <span>{c.name}</span>
                  {c.count > 0 && <small role={isLoading ? 'status' : undefined}>{isLoading ? 'Loading' : `${c.count} ${c.count === 1 ? 'entry' : 'entries'} · ${c.share}%`}</small>}
                  <Delta change={c.change} upIsGood={false} against={`its share in ${against}`} />
                </span>
                <span className="bd-row-value tabular-nums">
                  {formatCurrencyWhole(c.amount, currencySymbol)}
                  <span className="bd-row-chevron" aria-hidden="true">{c.count > 0 && <ChevronDownIcon size={14} />}</span>
                </span>
                <span className="bd-row-track" aria-hidden="true">
                  <span className="bd-fill-out" style={{ width: width(c.share) }} />
                  {c.previousShare > 0 && <i style={{ left: width(c.previousShare) }} />}
                </span>
              </Row>
              <Fold open={isOpen && !isLoading}>
                <div className="bd-row-entries">
                  {failed && (
                    <div className="bd-day-note" role="alert">
                      Could not load entries.
                      <Button size="sm" onClick={load}>Retry</Button>
                    </div>
                  )}
                  {!failed && entries && <CategoryEntries category={c} entries={entriesOf(c)} currencySymbol={currencySymbol} />}
                </div>
              </Fold>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}

/** Newest first, the first few until asked for the rest. */
function CategoryEntries({ category, entries, currencySymbol }) {
  const [showAll, setShowAll] = useState(false);
  const rows = (list) => (
    <EntryRows
      entries={list}
      noteOf={(t) => [formatDisplayDate(t.date, true), category.isRest && t.category !== t.name && t.category].filter(Boolean).join(' · ')}
      currencySymbol={currencySymbol}
    />
  );
  return (
    <>
      {rows(entries.slice(0, FIRST_ENTRIES))}
      <Fold open={showAll} className="bd-more-entries">{rows(entries.slice(FIRST_ENTRIES))}</Fold>
      {!showAll && entries.length > FIRST_ENTRIES && <Button size="sm" onClick={() => setShowAll(true)}>{`Show all ${entries.length}`}</Button>}
    </>
  );
}
