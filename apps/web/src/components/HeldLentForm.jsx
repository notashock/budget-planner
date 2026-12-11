import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CustomSelect } from './CustomSelect.jsx';
import { formatCurrency, toMinorUnits } from '@budget/engine';
import { api } from '../api.js';
import { AccountSelect } from './AccountSelect.jsx';
import { DatePicker } from './DatePicker.jsx';
import { Button } from './ui/Button.jsx';
import { FloorBreachNotice, anywayLabel } from './FloorBreachNotice.jsx';
import { checkFloor, findCashAccount } from '../utils/floorCheck.js';
import { findAlreadyLogged } from '../utils/entryAssists.js';

/**
 * Held & Lent money entry (ADR 0069).
 * Four actions, one per cash movement. None of them is income or expense:
 *   Receive to hold   (someone's money comes to you)    -> held, flow in
 *   Return            (you give their money back)       -> held, flow out
 *   Lend              (your money goes to someone)      -> lent, flow out
 *   Got back          (they repay you)                  -> lent, flow in
 */
export const HELD_LENT_ACTIONS = [
  { key: 'hold', direction: 'held', flow: 'in', label: 'Receive to hold', hint: "Someone's money is coming to you. You'll give it back." },
  { key: 'return', direction: 'held', flow: 'out', label: 'Return', hint: 'You are giving back money you were holding.' },
  { key: 'lend', direction: 'lent', flow: 'out', label: 'Lend', hint: 'Your money is going to someone. They will pay it back.' },
  { key: 'repaid', direction: 'lent', flow: 'in', label: 'Got back', hint: 'Someone is paying back money you lent.' }
];

const NEW_PERSON = '__new__';

function todayIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function HeldLentForm({
  bankAccounts = [],
  wallets = [],
  currencySymbol = '₹',
  month = null,
  simulation = null,
  accountSimulations = {},
  // Recorded entries, to spot money that is already logged as income or spending
  transactions = [],
  initialAction = 'hold',
  initialFundId = '',
  // Values carried over from another form (the entry modal's shared state), so
  // switching to Held/Lent keeps what the user already typed.
  initialValues = null,
  // A name suggested by the entry sheet ("from Ravi"), used when adding a new person
  initialPersonName = '',
  onValuesChange,
  onSaved,
  onCancel
}) {
  const primary = bankAccounts.find((b) => b.isPrimary) || bankAccounts[0] || wallets[0] || null;
  // Held and lent money moves through a bank account or wallet, never a card
  const carriedAccount = useMemo(() => {
    const id = initialValues?.accountId;
    if (!id) return null;
    const bank = bankAccounts.find((b) => String(b.id || b._id) === String(id));
    if (bank) return { accountType: 'bank', accountId: bank.id || bank._id };
    const wallet = wallets.find((w) => String(w.id || w._id) === String(id));
    if (wallet) return { accountType: 'wallet', accountId: wallet.id || wallet._id };
    return null;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [action, setAction] = useState(initialAction);
  const [funds, setFunds] = useState([]);
  const [fundId, setFundId] = useState(initialFundId || '');
  const [personName, setPersonName] = useState(initialPersonName || '');
  // Lend / hold: when the money should come back or be given back (optional)
  const [expectedDate, setExpectedDate] = useState('');
  const [amount, setAmount] = useState(initialValues?.amount ?? '');
  const [date, setDate] = useState(initialValues?.date || todayIso());
  const [note, setNote] = useState(initialValues?.note ?? '');
  const [accountType, setAccountType] = useState(
    carriedAccount ? carriedAccount.accountType : (primary && wallets.includes(primary) ? 'wallet' : 'bank')
  );
  const [accountId, setAccountId] = useState(
    carriedAccount ? carriedAccount.accountId : (primary ? (primary.id || primary._id) : '')
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // A second tap while the first save is in flight must not save it twice
  const savingRef = useRef(false);
  // The user said the matching logged entry is a different payment
  const [twinDismissedId, setTwinDismissedId] = useState(null);

  // Report edits back so the values survive switching to another tab
  useEffect(() => {
    onValuesChange?.({ amount, date, note, accountType, accountId });
  }, [amount, date, note, accountType, accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = HELD_LENT_ACTIONS.find((a) => a.key === action) || HELD_LENT_ACTIONS[0];
  const startsNew = current.key === 'hold' || current.key === 'lend';

  useEffect(() => {
    let alive = true;
    api.getPersonFunds()
      .then((res) => {
        if (alive) setFunds(Array.isArray(res?.funds) ? res.funds : []);
      })
      .catch(() => {
        if (alive) setFunds([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  // People that fit the chosen action. Returning or getting back needs someone with money outstanding.
  const matching = useMemo(() => funds.filter((f) => {
    if (f.direction !== current.direction) return false;
    return startsNew ? true : (f.outstanding > 0 || String(f.id) === String(fundId));
  }), [funds, current.direction, startsNew, fundId]);

  // Keep the picked person valid when the action changes
  useEffect(() => {
    if (fundId === NEW_PERSON) {
      if (!startsNew) setFundId(matching[0]?.id || '');
      return;
    }
    if (fundId && !matching.some((f) => String(f.id) === String(fundId))) {
      setFundId(startsNew ? NEW_PERSON : (matching[0]?.id || ''));
    } else if (!fundId) {
      setFundId(startsNew ? (matching.length ? matching[0].id : NEW_PERSON) : (matching[0]?.id || ''));
    }
  }, [action, matching]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedFund = funds.find((f) => String(f.id) === String(fundId)) || null;
  const outstanding = selectedFund ? selectedFund.outstanding : 0;

  // A return (or repayment) goes back through the account the money sits in, so
  // default to it. Taking it from another account lowers that account instead.
  const findAccount = (id) => {
    if (!id) return null;
    const bank = bankAccounts.find((b) => String(b.id || b._id) === String(id));
    if (bank) return { accountType: 'bank', accountId: bank.id || bank._id, name: bank.name };
    const wallet = wallets.find((w) => String(w.id || w._id) === String(id));
    if (wallet) return { accountType: 'wallet', accountId: wallet.id || wallet._id, name: wallet.name };
    return null;
  };
  const settleAccount = !startsNew && selectedFund ? findAccount(selectedFund.settleAccountId) : null;
  useEffect(() => {
    if (!settleAccount) return;
    setAccountType(settleAccount.accountType);
    setAccountId(settleAccount.accountId);
  }, [settleAccount?.accountId, action]); // eslint-disable-line react-hooks/exhaustive-deps
  const accountMismatch = settleAccount && String(settleAccount.accountId) !== String(accountId)
    ? { held: settleAccount.name, picked: findAccount(accountId)?.name || 'this account' }
    : null;

  // Same money already logged as income or spending? Logging it here too moves the cash twice.
  const twinCandidate = findAlreadyLogged(transactions, {
    flow: current.flow, amount: toMinorUnits(amount || 0, 100), date, accountId
  });
  const twin = twinCandidate && String(twinCandidate.id || twinCandidate._id) !== String(twinDismissedId) ? twinCandidate : null;
  const monthRef = month && month.year && month.month ? { year: month.year, month: month.month } : {};

  const useLoggedEntry = async () => {
    if (!twin || savingRef.current) return;
    if (!startsNew && !selectedFund) return;
    if (fundId === NEW_PERSON && !personName.trim()) {
      setError('Enter the person’s name.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const body = fundId === NEW_PERSON
        ? { personName: personName.trim(), direction: current.direction }
        : { personFundId: fundId };
      const saved = await api.reclassifyTransaction(twin.id || twin._id, body);
      onSaved?.(saved);
    } catch (err) {
      setError(err?.message || 'Could not move that entry. Please try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    if (savingRef.current) return;
    setError('');
    const minor = toMinorUnits(amount, 100);
    if (!minor || minor <= 0) {
      setError('Enter an amount above zero.');
      return;
    }
    if (!startsNew && !selectedFund) {
      setError(current.direction === 'held' ? 'No one has money held with you yet.' : 'No one owes you money yet.');
      return;
    }
    if (!startsNew && minor > outstanding) {
      setError(`That is more than the ${formatCurrency(outstanding, currencySymbol)} outstanding with ${selectedFund.personName}.`);
      return;
    }
    if (fundId === NEW_PERSON && !personName.trim()) {
      setError('Enter the person’s name.');
      return;
    }
    if (twin) {
      setError(`Is this the ${formatCurrency(Math.abs(twin.amount), currencySymbol)} “${twin.name || twin.title || 'entry'}” you already logged? Use that entry, or say it’s a different payment.`);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      let saved;
      if (fundId === NEW_PERSON) {
        saved = await api.createPersonFund({
          personName: personName.trim(),
          direction: current.direction,
          amount: minor,
          date,
          accountId: accountId || undefined,
          entryNote: note,
          ...monthRef,
          expectedSettleDate: startsNew && expectedDate ? expectedDate : undefined
        });
      } else {
        saved = await api.addPersonFundEntry(fundId, {
          flow: current.flow,
          amount: minor,
          date,
          accountId: accountId || undefined,
          note,
          ...monthRef
        });
        // Lending more / holding more can set or move the expected date
        if (startsNew && expectedDate && typeof api.updatePersonFund === 'function') {
          await api.updatePersonFund(fundId, { expectedSettleDate: expectedDate });
        }
      }
      onSaved?.(saved);
    } catch (err) {
      setError(err?.message || 'Could not save. Please try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const noAccounts = bankAccounts.length === 0 && wallets.length === 0;

  // Lending spends your own money, so it is checked against the safety floor.
  // Returning held money is not: it was never yours, so your own money is unchanged.
  const floorCheck = current.key === 'lend'
    ? checkFloor(findCashAccount(accountId, bankAccounts, wallets), toMinorUnits(amount || 0, 100), { simulation, accountSimulations })
    : null;

  return (
    <form autoComplete="off" className="hl-form" onSubmit={handleSubmit} data-testid="held-lent-form">
      <div className="hl-two-col">
        <div className="hl-col-primary">
          <div className="hl-actions" role="radiogroup" aria-label="What happened">
            {HELD_LENT_ACTIONS.map((a) => (
              <button
                key={a.key}
                type="button"
                role="radio"
                aria-checked={action === a.key}
                className={`hl-action ${action === a.key ? 'active' : ''} is-${a.flow}`}
                onClick={() => setAction(a.key)}
              >
                <span className="hl-action-arrow" aria-hidden="true">{a.flow === 'in' ? '↙' : '↗'}</span>
                <span>{a.label}</span>
              </button>
            ))}
          </div>

          <div className={`modal-amount-dock ${current.flow === 'in' ? 'is-positive' : 'is-transfer'}`}>
            <span className="modal-amount-prefix">{currencySymbol}</span>
            <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
              id="hl-amount"
              className="tabular-nums modal-amount-input entry-text"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              aria-label={`Amount (${currencySymbol})`}
              required
            />
            {!startsNew && selectedFund && (
              <button type="button" className="hl-fill" onClick={() => setAmount(String(outstanding / 100))}>
                All {formatCurrency(outstanding, currencySymbol)}
              </button>
            )}
          </div>

          <div className="sheet-group" role="group" aria-label="Details">
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="hl-person">{current.direction === 'held' ? 'Whose money' : 'Who'}</label>
              <div className="sheet-row-value">
                <CustomSelect
                  id="hl-person"
                  className="sheet-row-select"
                  value={fundId}
                  onChange={(e) => setFundId(e.target.value)}
                  options={[
                    ...matching.map((f) => ({
                      value: f.id,
                      label: f.personName,
                      sublabel: f.outstanding > 0 ? `${formatCurrency(f.outstanding, currencySymbol)} ${f.direction === 'held' ? 'held' : 'owed'}` : undefined
                    })),
                    ...(startsNew ? [{ value: NEW_PERSON, label: '+ New person' }] : []),
                    ...(!startsNew && matching.length === 0 ? [{ value: '', label: 'No one yet' }] : [])
                  ]}
                />
              </div>
            </div>
            {fundId === NEW_PERSON && (
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="hl-new-person">Name</label>
                <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                  id="hl-new-person"
                  className="sheet-row-input"
                  placeholder="Person name"
                  value={personName}
                  maxLength={80}
                  onChange={(e) => setPersonName(e.target.value)}
                  aria-label="Person name"
                  autoFocus
                />
              </div>
            )}
            <div className="sheet-row sheet-row-stack">
              <span className="sheet-row-label">{current.flow === 'in' ? 'Into account' : 'From account'}</span>
              <div className="sheet-row-value">
                {noAccounts ? (
                  <p className="hl-hint">Add a bank account or wallet first.</p>
                ) : (
                  <AccountSelect
                    accountType={accountType}
                    accountId={accountId}
                    onChange={({ accountType: t, accountId: id }) => {
                      setAccountType(t);
                      setAccountId(id);
                    }}
                    bankAccounts={bankAccounts}
                    wallets={wallets}
                    currencySymbol={currencySymbol}
                    simulation={simulation}
                    accountSimulations={accountSimulations}
                  />
                )}
              </div>
            </div>
            <div className="sheet-row">
              <span className="sheet-row-label">Date</span>
              <div className="sheet-row-value">
                <DatePicker compact value={date} onChange={setDate} month={month} required />
              </div>
            </div>
          </div>
          {accountMismatch && (
            <p className="hl-hint hl-hint-warn" data-testid="hl-account-mismatch">
              {current.key === 'return'
                ? `${selectedFund.personName}'s money went into ${accountMismatch.held}. Returning it from ${accountMismatch.picked} lowers ${accountMismatch.picked}.`
                : `The money lent to ${selectedFund.personName} left ${accountMismatch.held}. This puts it into ${accountMismatch.picked}.`}
            </p>
          )}
        </div>

        <div className="hl-col-secondary">
          <p className="hl-hint">{current.hint} It won&rsquo;t count as income or spending.</p>

          <div className="sheet-group" role="group" aria-label="Optional details">
            {startsNew && (
              <div className="sheet-row">
                <span className="sheet-row-label">
                  {current.key === 'lend' ? "They'll pay back by" : 'Give back by'}
                </span>
                <div className="sheet-row-value">
                  <DatePicker compact value={expectedDate} onChange={setExpectedDate} month={month} minDate={todayIso()} placeholder="No date" />
                </div>
              </div>
            )}
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="hl-note">Note (optional)</label>
              <input
                autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                id="hl-note"
                className="sheet-row-input"
                placeholder="Optional note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={200}
              />
            </div>
          </div>

          {twin && (
            <div className="hl-twin" role="status" data-testid="hl-already-logged">
              <p className="hl-twin-text">
                <strong>Already logged?</strong>{' '}
                “{twin.name || twin.title || 'An entry'}” ({formatCurrency(Math.abs(twin.amount), currencySymbol)}
                {twin.date ? `, ${String(twin.date).slice(0, 10)}` : ''}) already {current.flow === 'in' ? 'added this money' : 'took this money out'}.
                Logging it here too counts it twice.
              </p>
              <div className="hl-twin-actions">
                <Button variant="primary" size="sm" onClick={useLoggedEntry} disabled={saving}>Use that entry</Button>
                <Button variant="ghost" size="sm" onClick={() => { setTwinDismissedId(twin.id || twin._id); setError(''); }}>
                  It’s a different payment
                </Button>
              </div>
            </div>
          )}

          <FloorBreachNotice check={floorCheck} currencySymbol={currencySymbol} />
        </div>
      </div>

      {error && <div className="hl-error" role="alert">{error}</div>}

      <div className="hl-footer">
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
        <Button variant="primary" type="submit" disabled={saving || noAccounts}>
          {saving ? 'Saving…' : anywayLabel(current.label, floorCheck)}
        </Button>
      </div>
    </form>
  );
}
