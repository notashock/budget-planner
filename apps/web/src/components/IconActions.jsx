import React from 'react';

/**
 * What can be done to an open card, as small round icons. The Android copy is
 * widgets/icon_action.dart.
 *
 * actions: { label, icon, onClick, tone? } with tone 'good' | 'bad'. Only the icon is
 * drawn; the label is its name for screen readers and on hover.
 */
export function IconActions({ actions }) {
  return (
    <div className="tx-details-actions">
      {actions.map(({ label, icon: Icon, onClick, tone }) => (
        <button key={label} type="button" className={`tx-details-action${tone ? ` tone-${tone}` : ''}`} onClick={onClick} aria-label={label} title={label}>
          <Icon size={17} />
        </button>
      ))}
    </div>
  );
}
