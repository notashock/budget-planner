import React, { useId } from 'react';
import { formatCurrency, formatCurrencyWhole, groupSpendByCategory } from '@budget/engine';
import { Fold } from './motion/Fold.jsx';
import { MenuChevron } from './ui/Menu.jsx';

/**
 * A month's spending, the last part of Transactions' top card. Closed, it is a
 * line with the total and a small bar per category; open, the card grows and those bars give way to
 * the categories, largest first (top 5 + Other).
 *
 * It folds in and out as `shown` changes. Each bar is one hue split into paid (solid) and still-planned (lighter step
 * of the same hue) with a 2px surface gap; amounts sit at the bar end.
 */
export function SpendingCard({ title, events = [], currencySymbol = '₹', topN = 5, shown = true, open, onToggle }) {
  const id = useId();
  const { categories, total, max } = groupSpendByCategory(events, { topN });
  if (categories.length === 0 || total <= 0) return <Fold open={false} />;

  const hasPlanned = categories.some((c) => c.planned > 0);
  const hasPaid = categories.some((c) => c.paid > 0);

  return (
    <Fold open={shown}>
    <section className={`spend-card${open ? ' is-open' : ''}`}>
      <button type="button" className="spend-card-head" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span className="spend-card-title">{title}</span>
        <span className="spend-card-minis" aria-hidden="true">
          {categories.map((c) => (
            <span key={c.name} style={{ height: `${Math.max(18, (c.total / max) * 100)}%` }} />
          ))}
        </span>
        <span className="spend-card-total tabular-nums">{formatCurrencyWhole(total, currencySymbol)}</span>
        <MenuChevron />
      </button>

      <div id={id} className="spend-card-fold" aria-hidden={!open} inert={open ? undefined : ''}>
        <div>
          <div className="spend-card-body">
            {hasPaid && hasPlanned && (
              <ul className="cat-legend" aria-label="Legend">
                <li><span className="cat-swatch cat-paid" aria-hidden="true" />Paid</li>
                <li><span className="cat-swatch cat-planned" aria-hidden="true" />Planned</li>
              </ul>
            )}

            <ul className="cat-list">
              {categories.map((c, i) => {
                const paidPct = max > 0 ? (c.paid / max) * 100 : 0;
                const plannedPct = max > 0 ? (c.planned / max) * 100 : 0;
                return (
                  <li
                    key={c.name}
                    className="cat-row"
                    style={{ '--i': i }}
                    title={`${c.name}: ${formatCurrency(c.paid, currencySymbol)} paid, ${formatCurrency(c.planned, currencySymbol)} planned (${Math.round(c.share * 100)}% of spending)`}
                  >
                    <span className="cat-name">{c.name}</span>
                    <span
                      className="cat-track"
                      role="img"
                      aria-label={`${c.name}: ${formatCurrency(c.total, currencySymbol)}, ${Math.round(c.share * 100)}% of spending; ${formatCurrency(c.paid, currencySymbol)} paid, ${formatCurrency(c.planned, currencySymbol)} planned`}
                    >
                      {c.paid > 0 && <span className="cat-bar cat-paid" style={{ width: `${paidPct}%` }} />}
                      {c.planned > 0 && <span className="cat-bar cat-planned" style={{ width: `${plannedPct}%` }} />}
                    </span>
                    <span className="cat-value tabular-nums">{formatCurrencyWhole(c.total, currencySymbol)}</span>
                    <span className="cat-share tabular-nums">{Math.round(c.share * 100)}%</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </section>
    </Fold>
  );
}
