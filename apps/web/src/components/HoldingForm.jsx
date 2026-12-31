import React, { useState } from 'react';
import { HOLDING_TYPES, formatCurrency } from '@budget/engine';
import { CustomSelect } from './CustomSelect.jsx';
import { Switch } from './ui/Switch.jsx';

const TYPE_LABELS = {
  mutual_fund: 'Mutual fund', stocks: 'Stocks', deposit: 'Deposit', retirement: 'PF, NPS or PPF', gold: 'Gold', crypto: 'Crypto', business: 'Business',
  property: 'Property', vehicle: 'Vehicle', jewellery: 'Jewellery',
  home: 'Home', education: 'Education', personal: 'Personal', other: 'Other'
};
export const holdingTypeLabel = (type) => TYPE_LABELS[type] || 'Other';

const NAME_HINTS = { investment: 'e.g. Index fund', asset: 'e.g. Flat, car', loan: 'e.g. Home loan' };
const FIELD = { autoComplete: 'off', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other' };
const minor = (text) => Math.round(Number(text) * 100);
const typed = (value) => (value ? String(value / 100) : '');

/**
 * Add or edit an investment, asset or loan. `logged` is money already logged as invested that no
 * investment includes yet: with the switch on, the value typed here has it, so it counts once.
 */
export function HoldingForm({ kind, holding = null, logged = 0, includeLogged = false, currencySymbol = '₹', onSubmit, onDelete }) {
  const isLoan = kind === 'loan';
  const [value, setValue] = useState(holding ? String(holding.value / 100) : '');
  const [name, setName] = useState(holding?.name || '');
  const [type, setType] = useState(holding?.type || HOLDING_TYPES[kind][0]);
  const [income, setIncome] = useState(typed(holding?.monthlyIncome));
  const [rate, setRate] = useState(holding?.rate ?? '');
  const [paid, setPaid] = useState(holding?.putIn === null || holding?.putIn === undefined ? '' : String(holding.putIn / 100));
  const [includes, setIncludes] = useState(includeLogged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if ((await action()) === false) setBusy(false);
    } catch (err) {
      setError(err?.message || 'Could not save. Please try again.');
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    if (!name.trim() || value === '') return;
    run(() => onSubmit({
      name: name.trim(),
      type,
      value: minor(value),
      ...(isLoan ? { rate: rate === '' ? null : Number(rate) } : { monthlyIncome: minor(income || 0) }),
      ...(holding && !isLoan && { putIn: paid === '' ? null : minor(paid) }),
      ...(kind === 'investment' && logged > 0 && includes ? { includesLogged: true } : {})
    }));
  };

  return (
    <form autoComplete="off" className="form-stack" onSubmit={submit} data-testid="holding-form">
      <div className="modal-amount-dock">
        <span className="modal-amount-prefix">{currencySymbol}</span>
        <input {...FIELD}
          className="tabular-nums modal-amount-input entry-text"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          required
          placeholder="0.00"
          aria-label={isLoan ? 'Still owed' : 'Worth now'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <div className="sheet-group" role="group" aria-label="Details">
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="holding-name">Name</label>
          <input {...FIELD} id="holding-name" className="sheet-row-input" type="text" required maxLength={60}
            placeholder={NAME_HINTS[kind]} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="holding-type">Type</label>
          <div className="sheet-row-value">
            <CustomSelect
              id="holding-type"
              className="holding-type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              options={HOLDING_TYPES[kind].map((t) => ({ value: t, label: holdingTypeLabel(t) }))}
            />
          </div>
        </div>
        {isLoan ? (
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="holding-rate">Interest (% a year)</label>
            <input {...FIELD} id="holding-rate" className="sheet-row-input tabular-nums" type="number" inputMode="decimal"
              min="0" max="100" step="0.01" placeholder="Optional" value={rate} onChange={(e) => setRate(e.target.value)} />
          </div>
        ) : (
          <>
          {holding && (
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="holding-paid">You paid ({currencySymbol})</label>
              <input {...FIELD} id="holding-paid" className="sheet-row-input tabular-nums" type="number" inputMode="decimal"
                min="0" step="0.01" placeholder="Optional" value={paid} onChange={(e) => setPaid(e.target.value)} />
            </div>
          )}
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="holding-income">Pays a month ({currencySymbol})</label>
            <input {...FIELD} id="holding-income" className="sheet-row-input tabular-nums" type="number" inputMode="decimal"
              min="0" step="0.01" placeholder="Optional" value={income} onChange={(e) => setIncome(e.target.value)} />
          </div>
          </>
        )}
        {kind === 'investment' && logged > 0 && (
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="holding-logged">Includes {formatCurrency(logged, currencySymbol, 100, { decimals: 0 })} logged</label>
            <div className="sheet-row-value">
              <Switch id="holding-logged" label="Includes logged investments" checked={includes} onChange={setIncludes} />
            </div>
          </div>
        )}
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="sheet-actions holding-actions">
        <button type="submit" className="btn-primary" disabled={busy || !name.trim() || value === ''}>
          {busy ? 'Saving…' : holding ? 'Save changes' : 'Add'}
        </button>
        {holding && (
          <button type="button" className="holding-delete" disabled={busy} onClick={() => run(onDelete)}>Delete</button>
        )}
      </div>
    </form>
  );
}
