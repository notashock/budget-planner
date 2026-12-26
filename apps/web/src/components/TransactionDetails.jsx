import React from 'react';
import { MapPinIcon } from './Icons.jsx';

/**
 * What a transaction's card opens to: the details its row has no room for, and
 * what can be done to it. The Android copy is widgets/transaction_details.dart.
 *
 * rows: [label, value, tone?, mapUrl?] (empty values are left out); with a mapUrl
 * the value opens Google Maps;
 * actions: { label, icon, onClick, tone? } with tone 'good' | 'bad'. Only the icon is
 * drawn; the label is its name for screen readers and on hover.
 */
export function TransactionDetails({ rows, actions = [] }) {
  return (
    <div className="tx-details">
      <dl className="tx-details-list">
        {rows.filter((r) => r && r[1]).map(([label, value, tone, mapUrl]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={tone ? `tone-${tone}` : undefined}>
              {mapUrl ? (
                <a className="tx-details-map" href={mapUrl} target="_blank" rel="noopener noreferrer" title="Open in Google Maps">
                  <MapPinIcon size={13} />{value}
                </a>
              ) : value}
            </dd>
          </div>
        ))}
      </dl>
      {actions.length > 0 && (
        <div className="tx-details-actions">
          {actions.map(({ label, icon: Icon, onClick, tone }) => (
            <button key={label} type="button" className={`tx-details-action${tone ? ` tone-${tone}` : ''}`} onClick={onClick} aria-label={label} title={label}>
              <Icon size={17} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
