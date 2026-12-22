import React, { useEffect, useState } from 'react';
import { AnimatedModal } from './AnimatedModal.jsx';
import { SettleForm } from './SettleForm.jsx';
import { XIcon } from './Icons.jsx';

/**
 * Plans that open the details instead of being paid in one tap: income (a salary can start
 * a new cycle) and payments into another account. Neither can be undone in one step.
 */
export const needsPayDetails = (tx) => Boolean(tx?.isIncome || tx?.destinationAccountId);

/** "Confirm payment": what was actually paid, when and from where. onPay(txId, payment) */
export function SettleSheet({ bill, onClose, onPay, bankAccounts, wallets, creditCards, currencySymbol, simulation }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setError(''); }, [bill]);

  const handleSubmit = async (payment) => {
    setError('');
    setSubmitting(true);
    try {
      await onPay?.(bill.id || bill._id, payment);
      onClose();
    } catch (err) {
      setError(err?.message || 'Could not mark this bill as paid.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatedModal isOpen={Boolean(bill)} onClose={onClose} maxWidth="440px">
      {bill && (
        <div className="settle-modal">
          <div className="settle-modal-head">
            <div>
              <h3 className="settle-modal-title">Confirm payment</h3>
              <span className="settle-modal-sub">Enter what you actually paid and when</span>
            </div>
            <button type="button" className="tx-btn-icon-subtle" onClick={onClose} title="Close" aria-label="Close">
              <XIcon size={14} />
            </button>
          </div>
          <SettleForm
            bill={bill}
            bankAccounts={bankAccounts}
            wallets={wallets}
            creditCards={creditCards}
            currencySymbol={currencySymbol}
            simulation={simulation}
            onSubmit={handleSubmit}
            onCancel={onClose}
            submitting={submitting}
            error={error}
          />
        </div>
      )}
    </AnimatedModal>
  );
}
