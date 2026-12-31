import React from 'react';
import { IconActions } from './IconActions.jsx';

/**
 * What a transaction's card opens to: the details its row has no room for, and
 * what can be done to it. The Android copy is widgets/transaction_details.dart.
 *
 * children go between the two (a spend's refunds).
 *
 * rows: [label, value, tone?] (empty values are left out);
 * actions: see IconActions.
 */
export function TransactionDetails({ rows, actions = [], children = null }) {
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
      {children}
      {actions.length > 0 && <IconActions actions={actions} />}
    </div>
  );
}
