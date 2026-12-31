import React, { useState } from 'react';
import { formatCurrency, formatDisplayDate, formatEntryTime } from '@budget/engine';
import { Fold } from './motion/Fold.jsx';
import { TransactionDetails } from './TransactionDetails.jsx';
import { placeRow } from './PlaceLink.jsx';

/** On a closed card: its amount is net of refunds, which it opens to. */
export function RefundTag({ refunds = [] }) {
  if (refunds.length === 0) return null;
  return <span className="apple-tx-tag tx-tag refund-tag">{refunds.length === 1 ? '1 refund' : `${refunds.length} refunds`}</span>;
}

/**
 * A spend's refunds, under the amount paid in its open card. Each opens to its own details, one at a time.
 * The Android copy is in widgets/transaction_details.dart.
 */
export function RefundRows({ refunds = [], accountName, currencySymbol, actionsFor }) {
  const [openId, setOpenId] = useState(null);
  return refunds.map((refund) => {
    const id = String(refund.id || refund._id);
    const isOpen = openId === id;
    const date = formatDisplayDate(refund.date, true);
    return (
      <div key={id} className={`refund-row${isOpen ? ' is-open' : ''}`}>
        <div className="tx-row-main">
          <button type="button" className="tx-card-title tx-row-open" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : id)}>
            {refund.name || 'Refund'}
          </button>
          <div className="tx-row-caption">{date} · {accountName(refund)}</div>
        </div>
        <span className="tx-amount-display tabular-nums amount-credit">+{formatCurrency(Math.abs(refund.amount), currencySymbol)}</span>
        <Fold open={isOpen} reveal className="tx-row-fold">
          <TransactionDetails
            rows={[
              ['Type', 'Refund'],
              ['Date', [date, formatEntryTime(refund)].filter(Boolean).join(', ')],
              ['Category', refund.category || 'Uncategorised'],
              ['Account', accountName(refund)],
              placeRow(refund),
              ['Note', refund.note !== refund.name && refund.note],
              ['Status', 'Paid', 'good']
            ]}
            actions={actionsFor(refund)}
          />
        </Fold>
      </div>
    );
  });
}
