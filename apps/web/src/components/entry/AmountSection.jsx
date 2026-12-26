import React from 'react';
import { CycleButton } from '../ui/CycleButton.jsx';
import { CheckCircleIcon } from '../Icons.jsx';
import { QUICK_INCREMENTS } from './entryConstants.js';

/** The amount with its quick chips, and the Spend/Refund or One-Time/Recurring switch. */
export function AmountSection({
  currencySymbol, mode, amount, setAmount, isRefund, setIsRefund, itemType, setItemType, setMatchedItemId,
  setRefundTargetId, amountInputRef, fieldError, setFieldError, handleQuickIncrement, handleQuickClear
}) {
  return (
    <div className="form-group entry-box-3">
      <div className="entry-row-3">
        <label className="form-label entry-box-3" htmlFor="entry-amount">
          {mode === 'log' && `Amount (${currencySymbol})`}
          {mode === 'income' && `Amount (${currencySymbol})`}
          {mode === 'plan' && `Planned amount (${currencySymbol})`}
          {mode === 'transfer' && `Amount (${currencySymbol})`}
        </label>
        {mode === 'log' && (
          <CycleButton
            label="Type"
            className={`entry-cycle ${isRefund ? 'is-on credit-active-btn' : ''}`}
            options={[{ value: false, label: 'Spend' }, { value: true, label: 'Refund', icon: CheckCircleIcon }]}
            value={isRefund}
            onChange={(v) => {
              setIsRefund(v);
              setMatchedItemId('');
              setRefundTargetId('');
            }}
          />
        )}
        {mode === 'plan' && (
          <CycleButton
            label="Repeat"
            className="entry-cycle"
            options={[{ value: 'one-time', label: 'One-Time' }, { value: 'recurring', label: 'Recurring' }]}
            value={itemType}
            onChange={setItemType}
          />
        )}
      </div>

      <div className={`modal-amount-dock ${mode === 'income' || (mode === 'log' && isRefund) ? 'is-positive' : (mode === 'transfer' ? 'is-transfer' : '')}`}>
        <span className="modal-amount-prefix">{currencySymbol}</span>
        <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
          type="number"
          inputMode="decimal"
          step="0.01"
          min={mode === 'transfer' ? '0.01' : undefined}
          id="entry-amount"
          required
          autoFocus
          ref={amountInputRef}
          aria-invalid={fieldError?.id === 'entry-amount' || undefined}
          aria-describedby={fieldError?.id === 'entry-amount' ? 'entry-amount-error' : undefined}
          placeholder="0.00"
          value={amount}
          onChange={(e) => { setAmount(e.target.value); setFieldError(null); }}
          className="tabular-nums modal-amount-input entry-text"
        />
        {amount && (
          <button
            type="button"
            className="modal-amount-clear-btn"
            onClick={handleQuickClear}
            title="Clear amount"
          >
            Clear
          </button>
        )}
      </div>

      {fieldError?.id === 'entry-amount' && (
        <p id="entry-amount-error" className="field-error" role="alert">{fieldError.text}</p>
      )}

      <div className="modal-pills-row">
        <div className="modal-pills-left">
          {(QUICK_INCREMENTS[mode] || [100, 500, 1000, 2000]).map((inc) => (
            <button
              key={`quick-${inc}`}
              type="button"
              className="quick-amt-chip"
              onClick={() => handleQuickIncrement(inc)}
            >
              {inc >= 1000 ? `${inc / 1000}k` : inc}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
