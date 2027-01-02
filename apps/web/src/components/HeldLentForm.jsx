import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatCurrency, toMinorUnits } from '@budget/engine';
import { api } from '../api.js';
import { AccountChips } from './AccountChips.jsx';
import { CycleButton } from './ui/CycleButton.jsx';
import { favouriteChoice, rememberChoice } from '../utils/categoryBook.js';
import { DatePicker } from './DatePicker.jsx';
import { Button } from './ui/Button.jsx';
import { FloorBreachNotice, anywayLabel } from './FloorBreachNotice.jsx';
import { checkFloor, findCashAccount } from '../utils/floorCheck.js';
import { findAlreadyLogged } from '../utils/entryAssists.js';
import { localTodayIso } from '../utils/localDate.js';

/**
 * Held & Lent money entry (ADR 0069).
 * Four actions, one per cash movement. None of them is income or expense:
 *   Receive to hold   (someone's money comes to you)    -> held, flow in
 *   Return            (you give their money back)       -> held, flow out
 *   Lend              (your money goes to someone)      -> lent, flow out
 *   Got back          (they repay you)                  -> lent, flow in
 */
export const HELD_LENT_ACTIONS = [
  { key: 'lend', direction: 'lent', flow: 'out', label: 'Lend', cycleLabel: 'Lent', hint: 'Your money is going to someone. They will pay it back.' },
  { key: 'repaid', direction: 'lent', flow: 'in', label: 'Got back', cycleLabel: 'Got back', hint: 'Someone is paying back money you lent.' },
  { key: 'hold', direction: 'held', flow: 'in', label: 'Receive to hold', cycleLabel: 'Kept for them', hint: "Someone's money is coming to you. You'll give it back." },
  { key: 'return', direction: 'held', flow: 'out', label: 'Return', cycleLabel: 'Returned', hint: 'You are giving back money you were holding.' }
];

const ACTION_KEYS = HELD_LENT_ACTIONS.map((a) => a.key);

const NEW_PERSON = '__new__';

function todayIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return localTodayIso(d);
}

function inAMonth() {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return localTodayIso(d);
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
  // Unset: start on the action this person picks most (Receive to hold at first)
  initialAction,
  initialFundId = '',
  // Values carried over from another form (the entry modal's shared state), so
  // switching to Held/Lent keeps what the user already typed.
  initialValues = null,
  // A name suggested by the entry sheet ("from Ravi"), used when adding a new person
  initialPersonName = '',
  onValuesChange,
  onSaved,
  // In the entry sheet: the fields scroll and the save button stays in the footer, like its other forms
  inEntrySheet = false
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
  const [action, setAction] = useState(() => initialAction || favouriteChoice('person', ACTION_KEYS, 'hold'));
  const [funds, setFunds] = useState([]);
  const [fundId, setFundId] = useState(initialFundId || '');
  const pickedPerson = useRef(false); // the name takes the focus from the amount only when New person was tapped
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

  // More money for someone keeps the date already agreed; one that has passed, or was for settled money, is not reused
  const agreedDate = startsNew && outstanding > 0 && selectedFund.expectedSettleDate >= todayIso() ? selectedFund.expectedSettleDate : '';
  useEffect(() => {
    setExpectedDate(agreedDate);
  }, [agreedDate, fundId, current.direction]);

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
          ...monthRef,
          expectedSettleDate: startsNew ? expectedDate || null : undefined
        });
      }
      rememberChoice('person', current.key);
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

  const today = todayIso();
  const yesterday = todayIso(-1);
  const personLabel = current.direction === 'held' ? 'Whose money' : 'Who';
  const people = [
    ...matching.map((f) => ({ value: f.id, label: f.personName })),
    ...(startsNew ? [{ value: NEW_PERSON, label: '+ New person' }] : [])
  ];

  // Same order and look as the other entry forms: amount, then one group of
  // rows (what happened, who, account, when), then the optional bits.
  const fields = (
    <>
      <div className="form-group entry-box-3">
        <div className="entry-row-3"><label className="form-label entry-box-3" htmlFor="hl-amount">Amount ({currencySymbol})</label></div>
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
          required
          autoFocus={inEntrySheet}
        />
        {!startsNew && selectedFund && (
          <button type="button" className="hl-fill" onClick={() => setAmount(String(outstanding / 100))}>
            All {formatCurrency(outstanding, currencySymbol)}
          </button>
        )}
      </div>
      </div>

      <div className="sheet-group" role="group" aria-label="Details">
        <div className="sheet-row hl-what-row">
          <span className="sheet-row-label">What happened</span>
          <div className="sheet-row-value">
            <CycleButton
              label="What happened"
              data-testid="hl-action"
              className={`hl-action-cycle is-${current.flow}`}
              value={action}
              onChange={setAction}
              options={HELD_LENT_ACTIONS.map((a) => ({ value: a.key, label: a.cycleLabel }))}
            />
          </div>
        </div>
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="hl-note">Note</label>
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
        <p className="hl-hint hl-row-hint">{current.hint} It won&rsquo;t count as income or spending.</p>

        <div className="sheet-row sheet-row-stack">
          <span className="sheet-row-label" id="hl-person-label">{personLabel}</span>
          <div className="sheet-row-value">
            {people.length === 0 ? (
              <p className="hl-hint">{current.direction === 'held' ? 'No one has money held with you yet.' : 'No one owes you money yet.'}</p>
            ) : (
              <div className="entry-account-field">
                <div className="entry-pill-strip entry-account-chips" role="radiogroup" aria-labelledby="hl-person-label" data-testid="hl-person">
                  {people.map((p) => {
                    const on = String(p.value) === String(fundId);
                    return (
                      <button
                        key={p.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={`entry-choice-pill ${p.value === NEW_PERSON ? 'is-quiet' : ''} ${on ? 'is-selected' : ''}`}
                        onClick={() => { pickedPerson.current = true; setFundId(p.value); }}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
                {selectedFund && selectedFund.outstanding > 0 && (
                  <div className="entry-account-balance">
                    {formatCurrency(selectedFund.outstanding, currencySymbol)} {selectedFund.direction === 'held' ? 'held for them' : 'they owe you'}
                  </div>
                )}
              </div>
            )}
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
              autoFocus={!inEntrySheet || pickedPerson.current}
            />
          </div>
        )}

        <div className="sheet-row sheet-row-stack">
          <span className="sheet-row-label">{current.flow === 'in' ? 'Into account' : 'From account'}</span>
          <div className="sheet-row-value">
            {noAccounts ? (
              <p className="hl-hint">Add a bank account or wallet first.</p>
            ) : (
              <AccountChips
                label={current.flow === 'in' ? 'Into account' : 'From account'}
                dataTestId="hl-account"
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

        <div className="sheet-row sheet-row-stack">
          <span className="sheet-row-label">When</span>
          <div className="sheet-row-value"><div className="entry-when-row">
            <div className="entry-pill-strip">
              <button type="button" className={`entry-choice-pill ${date === today ? 'is-selected' : ''}`} onClick={() => setDate(today)}>Today</button>
              <button type="button" className={`entry-choice-pill ${date === yesterday ? 'is-selected' : ''}`} onClick={() => setDate(yesterday)}>Yesterday</button>
            </div>
            <DatePicker compact value={date} onChange={setDate} month={month} required />
          </div></div>
        </div>

        {startsNew && (
          <div className="sheet-row sheet-row-stack">
            <span className="sheet-row-label">{current.key === 'lend' ? "They'll pay back by" : 'Give back by'}</span>
            <div className="sheet-row-value"><div className="entry-when-row wraps">
              <div className="entry-pill-strip">
                {[['', 'No date'], [todayIso(7), 'In a week'], [inAMonth(), 'In a month']].map(([value, text]) => (
                  <button key={text} type="button" className={`entry-choice-pill ${expectedDate === value ? 'is-selected' : ''}`} onClick={() => setExpectedDate(value)}>
                    {text}
                  </button>
                ))}
              </div>
              <DatePicker compact value={expectedDate} onChange={setExpectedDate} month={month} minDate={today} placeholder="Pick date" />
            </div></div>
          </div>
        )}
      </div>

      {accountMismatch && (
        <p className="hl-hint hl-hint-warn" data-testid="hl-account-mismatch">
          {current.key === 'return'
            ? `${selectedFund.personName}'s money went into ${accountMismatch.held}. Returning it from ${accountMismatch.picked} lowers ${accountMismatch.picked}.`
            : `The money lent to ${selectedFund.personName} left ${accountMismatch.held}. This puts it into ${accountMismatch.picked}.`}
        </p>
      )}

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
    </>
  );
  const problem = error && <div className="hl-error" role="alert">{error}</div>;
  const submitLabel = saving ? 'Saving…' : anywayLabel(current.label, floorCheck);
  const blocked = saving || noAccounts;

  if (inEntrySheet) {
    return (
      <form autoComplete="off" className="entry-stack" onSubmit={handleSubmit} data-testid="held-lent-form">
        <div className="modal-form-scroll-body hl-form hl-flow">{fields}</div>
        <div className="entry-sticky-footer">
          {problem}
          <div className="modal-footer-row">
            <div />
            <button type="submit" className="btn-primary entry-submit" disabled={blocked}>{submitLabel}</button>
          </div>
        </div>
      </form>
    );
  }
  return (
    <form autoComplete="off" className="hl-form hl-flow" onSubmit={handleSubmit} data-testid="held-lent-form">
      {fields}
      {problem}
      <div className="sheet-actions">
        <Button variant="primary" type="submit" disabled={blocked}>{submitLabel}</Button>
      </div>
    </form>
  );
}
