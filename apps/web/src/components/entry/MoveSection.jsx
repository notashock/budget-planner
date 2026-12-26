import React from 'react';
import { formatCurrency } from '@budget/engine';
import { AccountChips } from '../AccountChips.jsx';

/** Where moved money goes: another account, or a card with its bill amounts. */
export function MoveSection({
  bankAccounts, wallets, currencySymbol, creditCards, setAmount, accountId, destAccountType,
  setDestAccountType, destAccountId, setDestAccountId, moveTarget, cardId, setCardId, selectedCard,
  handleInvertTransferAccounts
}) {
  return (
    <>
      <div className="sheet-group" role="group" aria-label={moveTarget === 'card' ? 'Card to pay' : 'Destination'}>
        {moveTarget === 'card' ? (
          <div className="sheet-row sheet-row-stack">
            <span className="sheet-row-label">Card to pay</span>
            <div className="sheet-row-value">
              <AccountChips
                label="Card to pay"
                accountType="credit_card"
                accountId={cardId}
                onChange={({ accountId: newId }) => setCardId(newId)}
                creditCards={creditCards}
                currencySymbol={currencySymbol}
                dataTestId="move-card-select"
              />
            </div>
          </div>
        ) : (
          <div className="sheet-row sheet-row-stack">
            <span className="sheet-row-label move-to-label">
              To
              <button
                type="button"
                className="btn-subtle modal-conduit-swap-btn entry-btn-5"
                onClick={handleInvertTransferAccounts}
                title="Swap source and destination"
              >
                <span className="modal-conduit-swap-icon">⇅</span>
                <span>Swap</span>
              </button>
            </span>
            <div className="sheet-row-value">
              <AccountChips
                label="To"
                dataTestId="move-to-chips"
                accountType={destAccountType}
                accountId={destAccountId}
                onChange={({ accountType: newType, accountId: newId }) => {
                  setDestAccountType(newType);
                  setDestAccountId(newId);
                }}
                bankAccounts={bankAccounts.filter((b) => String(b._id || b.id) !== String(accountId))}
                wallets={wallets.filter((w) => String(w._id || w.id) !== String(accountId))}
                showBalance={false}
              />
            </div>
          </div>
        )}
      </div>
      {moveTarget === 'card' && selectedCard && (
        <div className="move-bill-chips">
          {selectedCard.openBill?.remaining > 0 && (
            <button type="button" className="quick-amt-chip" onClick={() => setAmount(String(selectedCard.openBill.remaining / 100))}>
              Bill {formatCurrency(selectedCard.openBill.remaining, currencySymbol)}
            </button>
          )}
          {selectedCard.openBill?.minimumDue > 0 && (
            <button type="button" className="quick-amt-chip" onClick={() => setAmount(String(Math.min(selectedCard.openBill.minimumDue, selectedCard.openBill.remaining) / 100))}>
              Minimum {formatCurrency(Math.min(selectedCard.openBill.minimumDue, selectedCard.openBill.remaining), currencySymbol)}
            </button>
          )}
          {selectedCard.outstanding > 0 && (
            <button type="button" className="quick-amt-chip" onClick={() => setAmount(String(selectedCard.outstanding / 100))}>
              All owed {formatCurrency(selectedCard.outstanding, currencySymbol)}
            </button>
          )}
        </div>
      )}
      {moveTarget === 'card' && (
        <span className="field-hint">Paying a card moves money from your account to the card. It isn&rsquo;t counted as spending again.</span>
      )}
    </>
  );
}
