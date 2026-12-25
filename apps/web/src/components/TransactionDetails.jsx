import React from 'react';

/**
 * What a transaction's card opens to: the details its row has no room for, and
 * what can be done to it. The Android copy is widgets/transaction_details.dart.
 *
 * rows: [label, value, tone?] (empty values are left out);
 * actions: { label, onClick, tone?, wide? } with tone 'good' | 'bad'; wide for a long label.
 */
export function TransactionDetails({ rows, actions = [] }) {
  return (
    <div className="tx-details">
      <dl className="tx-details-list">
        {rows.filter((r) => r && r[1]).map(([label, value, tone]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={tone ? `tone-${tone}` : undefined}>{value}</dd>
          </div>
        ))}
      </dl>
      {actions.length > 0 && (
        <div className="tx-details-actions">
          {actions.map((a) => (
            <button key={a.label} type="button" className={`tx-details-action${a.tone ? ` tone-${a.tone}` : ''}${a.wide ? ' is-wide' : ''}`} onClick={a.onClick}>
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
