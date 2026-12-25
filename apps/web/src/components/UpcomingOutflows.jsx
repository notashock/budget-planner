import React from 'react';
import { formatCurrencyWhole, formatDisplayDate, getUpcomingOutflows } from '@budget/engine';
import { CheckCircleIcon, CheckIcon } from './Icons.jsx';
import { UnbilledCardsNotice } from './UnbilledCardsNotice.jsx';
import { MotionList } from './motion/MotionList.jsx';
import { RollingAmount } from './motion/RollingAmount.jsx';

/**
 * The next week's planned outflows, overdue items pinned first, with a total
 * and how many days until the next salary. The most actionable list on the
 * page, lifted out of the full-month timeline. Card spending not billed yet
 * shares the card.
 */
export function UpcomingOutflows({
  events = [],
  todayStr = null,
  windowDays = 7,
  currencySymbol = '₹',
  isReviewMode = false,
  onPay = null,
  title = null,
  maxRows = 6,
  unbilled = null
}) {
  const notice = unbilled?.amount > 0 && <UnbilledCardsNotice unbilled={unbilled} currencySymbol={currencySymbol} />;
  if (!todayStr) {
    return notice ? <div className="summary-card plan-insight-card plan-upcoming-card">{notice}</div> : null;
  }
  const { items, total, overdueCount, daysToSalary } = getUpcomingOutflows(events, todayStr, windowDays);

  const shown = items.slice(0, maxRows);
  const rowId = (item) => `${item.transactionId || item.itemId || item._id || item.id || item.label}-${item.date}`;
  const hidden = items.length - shown.length;
  const subtitle = [
    items.length > 0 && `${items.length} payment${items.length === 1 ? '' : 's'}`,
    overdueCount > 0 && `${overdueCount} overdue`,
    daysToSalary !== null && (daysToSalary === 0 ? 'salary due today' : `${daysToSalary} day${daysToSalary === 1 ? '' : 's'} to salary`)
  ].filter(Boolean).join(' · ');

  return (
    <section className="summary-card plan-insight-card plan-upcoming-card" aria-labelledby="upcoming-title">
      <div className="pic-head">
        <h3 id="upcoming-title" className="pic-title">{title || `Next ${windowDays} days`}</h3>
        <span className="pic-total tabular-nums"><RollingAmount value={total} format={(v) => formatCurrencyWhole(v, currencySymbol)} /></span>
      </div>

      {subtitle && <p className="pic-sub">{subtitle}</p>}

      {items.length === 0 ? (
        <div className="upcoming-empty">
          <CheckCircleIcon size={16} />
          <span>Nothing to pay this week.</span>
        </div>
      ) : (
        <MotionList version={shown.map(rowId).join('|')}>
        <ul className="upcoming-list">
          {shown.map((item, idx) => {
            const targetId = item.transactionId || item.itemId || item._id || item.id;
            const when = item.isOverdue
              ? `Overdue · ${formatDisplayDate(item.dueDate, true)}`
              : item.isDueToday
                ? 'Due today'
                : formatDisplayDate(item.date, true);
            return (
              <li
                key={`${rowId(item)}-${idx}`}
                data-row={rowId(item)}
                className={`upcoming-row ${item.isOverdue ? 'is-overdue' : item.isDueToday ? 'is-today' : ''}`}
              >
                {/* Same round button as the Planned list on Transactions */}
                {!isReviewMode && onPay && targetId && (
                  <button
                    type="button"
                    className={`tx-mark-paid timeline-mark-paid ${item.isOverdue ? 'overdue' : ''}`}
                    onClick={() => onPay(item)}
                    aria-label={`Mark ${item.label || 'payment'} as paid`}
                    title="Mark as paid"
                  >
                    <CheckIcon size={12} />
                  </button>
                )}
                <span className="upcoming-main">
                  <span className="upcoming-name">{item.label || item.name || 'Planned payment'}</span>
                  <span className="upcoming-when">{when}</span>
                </span>
                <span className="upcoming-amount tabular-nums">{formatCurrencyWhole(item.outflow, currencySymbol)}</span>
              </li>
            );
          })}
        </ul>
        </MotionList>
      )}

      {hidden > 0 && (
        <p className="pic-note">+{hidden} more in details.</p>
      )}

      {notice}
    </section>
  );
}
