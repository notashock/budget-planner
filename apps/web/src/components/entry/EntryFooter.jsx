import React from 'react';
import { ConsequenceLine } from '../ConsequenceLine.jsx';

/** What the entry does to the account, and the save buttons. */
export function EntryFooter({
  initialItem, bankAccounts, wallets, currencySymbol, simulation, accountSimulations, creditCards, mode,
  amount, accountType, accountId, isRefund, isSubmitting, handleSwitchMode, canAddAnother,
  submitAndAddAnother, hasZeroAccounts, floorBreach, sheetAction
}) {
  return (
    <div className="entry-sticky-footer">
      {(() => {
        if (mode === 'plan') return null;
        const isTransfer = mode === 'transfer';
        const pools = { bank: bankAccounts, wallet: wallets, credit_card: creditCards };
        const acc = (pools[accountType] || []).find((a) => String(a._id || a.id) === String(accountId));
        const flow = mode === 'income' || (mode === 'log' && isRefund) ? 'in' : 'out';
        if (isTransfer && accountType === 'credit_card') return null;
        return (
          <ConsequenceLine
            account={acc}
            accountType={accountType}
            amount={Math.round(Math.abs(Number(amount) || 0) * 100)}
            flow={flow}
            simulation={simulation}
            accountSimulations={accountSimulations}
            currencySymbol={currencySymbol}
          />
        );
      })()}

      <div className="modal-footer-row">
        {mode === 'plan' && !initialItem ? (
          <button type="button" className="link-btn" onClick={() => handleSwitchMode('log')}>
            Already paid? Log it as spend
          </button>
        ) : canAddAnother ? (
          <button
            type="button"
            className="btn-subtle entry-add-another"
            onClick={submitAndAddAnother}
            disabled={hasZeroAccounts || isSubmitting}
            title="Ctrl + Enter (⌘ + Enter on Mac)"
          >
            <span>Add &amp; log another</span>
            <kbd className="entry-kbd-hint" aria-hidden="true">
              {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘↵' : 'Ctrl↵'}
            </kbd>
          </button>
        ) : (
          <div />
        )}

        <button
          type="submit"
          className={`btn-primary entry-submit ${mode === 'log' && isRefund ? 'is-positive' : ''} ${floorBreach ? 'is-warn' : ''}`}
          disabled={(mode !== 'transfer' && hasZeroAccounts) || isSubmitting}
        >
          {sheetAction}
        </button>
      </div>
    </div>
  );
}
