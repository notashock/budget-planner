import React, { useEffect, useState } from 'react';
import { AnimatedModal } from './AnimatedModal.jsx';
import { SettleForm } from './SettleForm.jsx';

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
    <AnimatedModal isOpen={Boolean(bill)} onClose={onClose} maxWidth="440px" title="Confirm payment">
      {bill && (
        <SettleForm
          bill={bill}
          bankAccounts={bankAccounts}
          wallets={wallets}
          creditCards={creditCards}
          currencySymbol={currencySymbol}
          simulation={simulation}
          onSubmit={handleSubmit}
          submitting={submitting}
          error={error}
        />
      )}
    </AnimatedModal>
  );
}
