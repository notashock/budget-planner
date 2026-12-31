import React, { useState } from 'react';
import { CycleButton } from './ui/CycleButton.jsx';
import { AccountChips } from './AccountChips.jsx';
import { DatePicker } from './DatePicker.jsx';
import { localTodayIso } from '../utils/localDate.js';

const PRIORITIES = [
  { value: 0, label: 'High' },
  { value: 1, label: 'Medium' },
  { value: 2, label: 'Low' }
];

function fundingOf(goal) {
  const walletId = goal?.fundingWalletId?._id || goal?.fundingWalletId;
  if (walletId) return { accountType: 'wallet', accountId: walletId };
  const bankId = goal?.fundingBankAccountId?._id || goal?.fundingBankAccountId || goal?.fundingAccountId;
  return { accountType: 'bank', accountId: bankId || '' };
}

/**
 * Edit a purchase goal: name, price, priority, the date it is wanted by and the account it is paid from.
 * onSubmit(updates) where updates only holds the fields that changed.
 */
export function GoalEditForm({ goal, bankAccounts = [], wallets = [], currencySymbol = '₹', onSubmit, onCancel }) {
  const start = fundingOf(goal);
  const [name, setName] = useState(goal?.name || '');
  const [price, setPrice] = useState(goal?.targetAmount ? String(goal.targetAmount / 100) : '');
  const [priority, setPriority] = useState(Number(goal?.priority) || 0);
  const [wantedBy, setWantedBy] = useState(goal?.targetDate || '');
  const [accountType, setAccountType] = useState(start.accountType);
  const [accountId, setAccountId] = useState(start.accountId);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    setError('');
    const minor = Math.round(Math.abs(Number(price) || 0) * 100);
    if (!name.trim()) return setError('Give the goal a name.');
    if (!minor) return setError('Enter the price.');
    // Send only what changed, so untouched fields are never rewritten
    const updates = {};
    if (name.trim() !== (goal?.name || '')) updates.name = name.trim();
    if (minor !== Number(goal?.targetAmount || 0)) updates.targetAmount = minor;
    if (priority !== (Number(goal?.priority) || 0)) updates.priority = priority;
    if (wantedBy !== (goal?.targetDate || '')) updates.targetDate = wantedBy || null;
    if (String(accountId || '') !== String(start.accountId || '')) updates.fundingAccountId = accountId || null;
    if (Object.keys(updates).length === 0) {
      onCancel?.();
      return;
    }
    setSaving(true);
    try {
      await onSubmit?.(updates);
    } catch (err) {
      setError(err?.message || 'Could not save the goal.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form autoComplete="off" className="form-stack" onSubmit={handleSubmit} data-testid="goal-edit-form">
      <div className="modal-amount-dock">
        <span className="modal-amount-prefix">{currencySymbol}</span>
        <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
          id="goal-edit-price"
          className="tabular-nums modal-amount-input entry-text"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          aria-label={`Price (${currencySymbol})`}
        />
      </div>
      <div className="sheet-group" role="group" aria-label="Details">
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="goal-edit-name">Goal</label>
          <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" id="goal-edit-name" className="sheet-row-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="sheet-row">
          <span className="sheet-row-label">Priority</span>
          <div className="sheet-row-value">
            <CycleButton label="Priority" options={PRIORITIES} value={priority} onChange={setPriority} />
          </div>
        </div>
        <div className="sheet-row">
          <span className="sheet-row-label">Wanted by</span>
          <div className="sheet-row-value">
            <DatePicker compact label="Wanted by" value={wantedBy} onChange={setWantedBy} minDate={localTodayIso()} placeholder="No date" />
          </div>
        </div>
        <div className="sheet-row sheet-row-stack">
          <span className="sheet-row-label">Pay from</span>
          <div className="sheet-row-value">
            <AccountChips
              label="Pay from"
              accountType={accountType}
              accountId={accountId}
              onChange={({ accountType: t, accountId: id }) => {
                setAccountType(t);
                setAccountId(id);
              }}
              bankAccounts={bankAccounts}
              wallets={wallets}
              currencySymbol={currencySymbol}
            />
          </div>
        </div>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  );
}
