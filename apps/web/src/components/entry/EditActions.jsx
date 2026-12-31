import React from 'react';

/** What an edit changes, with Change type and Delete. */
export function EditSummary({
  onDeleteEntry, onConvertEntry, mode, confirmDelete, setConfirmDelete, showConvert, setShowConvert,
  editChanges
}) {
  return (
    <div className="edit-summary" data-testid="edit-summary">
      <p className="edit-summary-text">
        {editChanges.length === 0
          ? 'No changes yet'
          : <>Changing: {editChanges.map((c, i) => (
              <span key={c.label} className="edit-change">
                {i > 0 && ' · '}{c.label} <span className="edit-from">{c.from || '—'}</span> → <strong>{c.to || '—'}</strong>
              </span>
            ))}</>}
      </p>
      <div className="edit-summary-actions">
        {onConvertEntry && (mode === 'log' || mode === 'income') && !confirmDelete && (
          <button type="button" className="link-btn" aria-expanded={showConvert} onClick={() => setShowConvert((v) => !v)}>
            Change type
          </button>
        )}
        {onDeleteEntry && !confirmDelete && (
          <button type="button" className="link-btn danger" onClick={() => setConfirmDelete(true)}>Delete</button>
        )}
      </div>
    </div>
  );
}

/** Pick another type for the entry being edited. */
export function ConvertMenu({
  initialItem, onConvertEntry, mode, amount, accountId, description, date, place, tag, setShowConvert, onInvest
}) {
  return (
    <div className="inline-confirm convert-menu" role="group" aria-label="Change type to" data-testid="convert-menu">
      <span>Change this {mode === 'income' ? 'income' : 'spend'} to:</span>
      <div className="inline-confirm-actions">
        {[
          ['log', 'Spend'],
          ['income', 'Income'],
          ['transfer', 'Move']
        ].filter(([target]) => target !== mode).map(([target, label]) => (
          <button
            key={target}
            type="button"
            className="btn-subtle"
            onClick={() => {
              setShowConvert(false);
              onConvertEntry(initialItem, target, {
                amount: Math.round(Math.abs(Number(amount) || 0) * 100),
                date,
                note: description.trim(),
                place,
                accountId,
                category: tag
              });
            }}
          >
            {label}
          </button>
        ))}
        {/* The same entry, put into an investment or asset */}
        {mode === 'log' && initialItem.amount > 0 && initialItem.origin !== 'goal' && (
          <button type="button" className="btn-subtle" onClick={() => { setShowConvert(false); onInvest(); }}>Investment</button>
        )}
      </div>
      <span className="field-hint">The {mode === 'income' ? 'income' : 'spend'} is replaced once the new entry is saved.</span>
    </div>
  );
}

/** Asks before the entry is deleted. */
export function DeleteConfirm({
  initialItem, onDeleteEntry, mode, setConfirmDelete, deleting, setDeleting, setFormError, triggerExit
}) {
  return (
    <div className="inline-confirm" role="alertdialog" aria-label="Delete this entry?" data-testid="delete-confirm">
      <span>Delete this {mode === 'transfer' ? 'transfer' : (mode === 'plan' ? 'planned bill' : (mode === 'income' ? 'income' : 'spend'))}? This can't be undone.</span>
      <div className="inline-confirm-actions">
        <button type="button" className="btn-subtle" onClick={() => setConfirmDelete(false)}>Keep</button>
        <button
          type="button"
          className="btn-primary danger"
          disabled={deleting}
          onClick={async () => {
            setDeleting(true);
            setFormError('');
            try {
              await onDeleteEntry(initialItem);
              triggerExit();
            } catch (err) {
              setFormError(err?.message || 'Could not delete. Please try again.');
              setConfirmDelete(false);
            } finally {
              setDeleting(false);
            }
          }}
        >
          {deleting ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </div>
  );
}
