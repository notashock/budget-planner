import React, { useState } from 'react';
import { formatCurrency, formatDisplayDate, toMinorUnits } from '@budget/engine';
import { api } from '../api.js';
import { AccountChips } from './AccountChips.jsx';
import { DatePicker } from './DatePicker.jsx';
import { Button } from './ui/Button.jsx';
import { FloorBreachNotice, anywayLabel } from './FloorBreachNotice.jsx';
import { checkFloor, findCashAccount, getAccountLiveBalance } from '../utils/floorCheck.js';
import { CreditCardIcon } from './Icons.jsx';

const pad = (n) => String(n).padStart(2, '0');
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * The account type ('bank' | 'wallet') of the account a card's bill is paid from.
 * AccountSelect lists one type at a time, so opening a form with the wrong type
 * shows the wrong list and can switch the pay-from account on save.
 */
export function resolvePayFromType(accountId, bankAccounts = [], wallets = []) {
  if (accountId && wallets.some((w) => String(w.id || w._id) === String(accountId))) return 'wallet';
  if (!accountId && bankAccounts.length === 0 && wallets.length > 0) return 'wallet';
  return 'bank';
}

/** Pay a bill in full, the minimum, or another amount, from a bank account or wallet. */
export function PayBillForm({ card, bill, bankAccounts = [], wallets = [], currencySymbol = '₹', simulation = null, onSaved }) {
  const [choice, setChoice] = useState('full');
  const [custom, setCustom] = useState('');
  const fallbackPayer = bankAccounts.find((b) => b.isPrimary) || bankAccounts[0] || wallets[0] || null;
  const initialPayFrom = card.payFromAccountId || (fallbackPayer ? (fallbackPayer.id || fallbackPayer._id) : '');
  const [payType, setPayType] = useState(() => resolvePayFromType(initialPayFrom, bankAccounts, wallets));
  const [payFrom, setPayFrom] = useState(initialPayFrom);
  const [date, setDate] = useState(localToday);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const money = (minor) => formatCurrency(minor || 0, currencySymbol, 100, { decimals: 'auto' });
  const minimum = Math.min(bill.remaining, bill.minimumDue || 0);
  const amounts = { full: bill.remaining, minimum, custom: Math.max(0, toMinorUnits(custom || 0, 100)) };
  const amount = amounts[choice];
  const options = [
    { key: 'full', label: 'Full', value: money(bill.remaining) },
    ...(minimum > 0 && minimum < bill.remaining ? [{ key: 'minimum', label: 'Minimum', value: money(minimum) }] : []),
    { key: 'custom', label: 'Other', value: choice === 'custom' && amount > 0 ? money(amount) : 'Amount' }
  ];

  const total = Math.max(bill.amount || 0, bill.remaining);
  const paid = total - bill.remaining;
  const left = Math.max(0, bill.remaining - amount);
  const owed = Math.max(bill.remaining, card.outstanding || 0);
  const share = (v) => `${total > 0 ? Math.min(100, (v / total) * 100) : 0}%`;

  const payer = findCashAccount(payFrom, bankAccounts, wallets);
  const after = payer ? getAccountLiveBalance(payer, simulation) - amount : null;
  const floorCheck = checkFloor(payer, amount, { simulation });

  const submit = async (e) => {
    e?.preventDefault?.();
    setError('');
    if (!amount || amount <= 0) return setError('Enter an amount to pay.');
    if (amount > owed) return setError(`You owe ${money(owed)} on this card.`);
    if (!payFrom) return setError('Choose the account to pay from.');
    setSaving(true);
    try {
      await api.payCardStatement(bill.statementId, { amount, fromAccountId: payFrom, date });
      onSaved?.();
    } catch (err) {
      setError(err?.message || 'Could not record the payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form autoComplete="off" className="hl-form pay-bill" onSubmit={submit} data-testid="pay-bill-form">
      <div className="pay-bill-card">
        <div className="pay-bill-line">
          <span className="pay-bill-name"><CreditCardIcon size={14} />{card.name}</span>
          <span className={bill.isOverdue ? 'pay-bill-late' : undefined}>
            {bill.isOverdue ? 'Overdue since' : 'Due'} {formatDisplayDate(bill.dueDate, false)}
          </span>
        </div>
        {choice === 'custom' ? (
          <label className="pay-bill-amount tabular-nums">
            <span aria-hidden="true">{currencySymbol}</span>
            <input autoFocus autoComplete="off" aria-label="Other amount" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={custom} onChange={(e) => { setCustom(e.target.value); setError(''); }} />
          </label>
        ) : (
          <output className="pay-bill-amount tabular-nums">{money(amount)}</output>
        )}
        <div className="pay-bill-bar" aria-hidden="true">
          <span className="is-paid" style={{ width: share(paid) }} />
          <span style={{ width: share(Math.min(amount, bill.remaining)) }} />
        </div>
        <div className="pay-bill-line tabular-nums">
          <span>{paid > 0 ? `${money(paid)} paid` : `Bill ${money(total)}`}</span>
          <span>{money(left)} left</span>
        </div>
      </div>

      <div className="pay-bill-options" role="radiogroup" aria-label="How much to pay">
        {options.map((o) => (
          <button key={o.key} type="button" role="radio" aria-checked={choice === o.key} onClick={() => { setChoice(o.key); setError(''); }}>
            <span>{o.label}</span>{' '}
            <strong className="tabular-nums">{o.value}</strong>
          </button>
        ))}
      </div>

      <div className="sheet-group" role="group" aria-label="Details">
        <div className="sheet-row sheet-row-stack">
          <span className="sheet-row-label">Pay from</span>
          <div className="sheet-row-value">
            <AccountChips
              label="Pay from"
              accountType={payType}
              accountId={payFrom}
              onChange={({ accountType, accountId }) => {
                setPayType(accountType);
                setPayFrom(accountId);
              }}
              bankAccounts={bankAccounts}
              wallets={wallets}
              currencySymbol={currencySymbol}
              showBalance={false}
            />
          </div>
        </div>
        {after !== null && (
          <div className="sheet-row">
            <span className="sheet-row-label">Balance after</span>
            <span className={`sheet-row-value pay-bill-after tabular-nums ${after < 0 ? 'pay-bill-late' : ''}`}>{money(after)}</span>
          </div>
        )}
        <div className="sheet-row">
          <span className="sheet-row-label">Date</span>
          <div className="sheet-row-value">
            <DatePicker compact value={date} onChange={setDate} required />
          </div>
        </div>
      </div>
      {after < 0 && !floorCheck?.breaches && <p className="pay-bill-late" role="status">{payer.name} doesn’t hold that much.</p>}
      <FloorBreachNotice check={floorCheck} currencySymbol={currencySymbol} />
      {error && <div className="hl-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : anywayLabel(`Pay ${money(amount)}`, floorCheck)}</Button>
      </div>
    </form>
  );
}
