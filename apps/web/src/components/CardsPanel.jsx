import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatCurrency, formatDisplayDate, toMinorUnits } from '@budget/engine';
import { api } from '../api.js';
import { AnimatedModal } from './AnimatedModal.jsx';
import { AccountChips } from './AccountChips.jsx';
import { DatePicker } from './DatePicker.jsx';
import { Button } from './ui/Button.jsx';
import { FloorBreachNotice, anywayLabel } from './FloorBreachNotice.jsx';
import { checkFloor, findCashAccount } from '../utils/floorCheck.js';
import { CreditCardIcon, EditIcon, AlertTriangleIcon } from './Icons.jsx';
import { Fold } from './motion/Fold.jsx';
import { MotionList } from './motion/MotionList.jsx';

const BAND_TONE = {
  comfortable: 'good',
  'on-track': 'good',
  tight: 'warn',
  over: 'bad'
};

const money = (minor, symbol) => formatCurrency(minor || 0, symbol, 100, { decimals: 'auto' });
const toMajorInput = (minor) => (minor ? String(Math.round(minor) / 100) : '');
const dayLabel = (iso) => (iso ? formatDisplayDate(iso, false) : '—');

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

/** Small ring for the 0-100 Card Payability Score. */
function ScoreRing({ score, band, label }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  return (
    <div className={`cc-score tone-${BAND_TONE[band] || 'good'}`} role="img" aria-label={`Payability score ${score} of 100, ${label}`}>
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r={r} className="cc-score-track" />
        <circle
          cx="28" cy="28" r={r}
          className="cc-score-arc"
          strokeDasharray={`${c * pct} ${c}`}
          transform="rotate(-90 28 28)"
        />
      </svg>
      <span className="cc-score-value tabular-nums">{score}</span>
    </div>
  );
}

/** Add or edit a card. The bill generation day and due day are always the user's. */
function CardForm({ card = null, bankAccounts, wallets, currencySymbol, onSaved }) {
  const isEdit = Boolean(card);
  const firstPayer = bankAccounts.find((b) => b.isPrimary) || bankAccounts[0] || wallets[0] || null;
  const [name, setName] = useState(card?.name || '');
  const [limit, setLimit] = useState(toMajorInput(card?.creditLimit));
  const originalOwed = isEdit ? Math.max(0, -(card?.openingBalance || 0)) : 0;
  const [owed, setOwed] = useState(isEdit ? toMajorInput(originalOwed) : '');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Changing what was owed when the card was added shifts every balance since then
  const owedShift = isEdit ? toMinorUnits(owed || 0, 100) - originalOwed : 0;
  const [statementDay, setStatementDay] = useState(card?.statementDay ? String(card.statementDay) : '');
  const [dueDay, setDueDay] = useState(card?.dueDay ? String(card.dueDay) : '');
  const initialPayFrom = card?.payFromAccountId || (firstPayer ? (firstPayer.id || firstPayer._id) : '');
  const [payType, setPayType] = useState(() => resolvePayFromType(initialPayFrom, bankAccounts, wallets));
  const [payFrom, setPayFrom] = useState(initialPayFrom);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e?.preventDefault?.();
    setError('');
    if (!name.trim()) return setError('Give the card a name.');
    const sd = Number(statementDay);
    const dd = Number(dueDay);
    if (!Number.isInteger(sd) || sd < 1 || sd > 31) return setError('Bill generation day must be between 1 and 31.');
    if (!Number.isInteger(dd) || dd < 1 || dd > 31) return setError('Due day must be between 1 and 31.');
    const body = {
      name: name.trim(),
      creditLimit: toMinorUnits(limit || 0, 100),
      statementDay: sd,
      dueDay: dd,
      payFromAccountId: payFrom || null,
      currentOutstanding: toMinorUnits(owed || 0, 100)
    };
    setSaving(true);
    try {
      if (isEdit) await api.updateCard(card.id, body);
      else await api.createCard(body);
      onSaved?.();
    } catch (err) {
      setError(err?.message || 'Could not save the card.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form autoComplete="off" noValidate className="hl-form" onSubmit={submit} data-testid="card-form">
      <div className="sheet-group" role="group" aria-label="Card">
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="cc-name">Card name</label>
          <input autoComplete="off" id="cc-name" className="sheet-row-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. HDFC Millennia" />
        </div>
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="cc-limit">Credit limit ({currencySymbol})</label>
          <input autoComplete="off" id="cc-limit" className="sheet-row-input tabular-nums" type="number" min="0" step="1" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="0" />
        </div>
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="cc-owed">{isEdit ? 'Owed when added' : 'Owed right now'} ({currencySymbol})</label>
          <input autoComplete="off" id="cc-owed" className="sheet-row-input tabular-nums" type="number" min="0" step="0.01" inputMode="decimal" value={owed} onChange={(e) => setOwed(e.target.value)} placeholder="0" />
        </div>
      </div>
      {owedShift !== 0 && (
        <p className="history-warning" role="note" data-testid="card-owed-warning">
          Changing this shifts what the card owed on every day since it was added by{' '}
          <strong className="tabular-nums">{owedShift > 0 ? '+' : '−'}{money(Math.abs(owedShift), currencySymbol)}</strong>.
        </p>
      )}
      <div>
        <div className="sheet-group" role="group" aria-label="Bill days">
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="cc-sday">Bill generation day</label>
            <input autoComplete="off" id="cc-sday" className="sheet-row-input tabular-nums" type="number" min="1" max="31" inputMode="numeric" value={statementDay} onChange={(e) => setStatementDay(e.target.value)} placeholder="1 to 31" />
          </div>
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="cc-dday">Payment due day</label>
            <input autoComplete="off" id="cc-dday" className="sheet-row-input tabular-nums" type="number" min="1" max="31" inputMode="numeric" value={dueDay} onChange={(e) => setDueDay(e.target.value)} placeholder="1 to 31" />
          </div>
        </div>
        <p className="acct-form-note">On the bill generation day the app adds up this card&rsquo;s spending into a bill for you to confirm. If the due day comes before the bill day, it is due the next month.</p>
      </div>
      <div className="sheet-group" role="group" aria-label="Payment">
        <div className="sheet-row sheet-row-stack">
          <span className="sheet-row-label">Pay the bill from</span>
          <div className="sheet-row-value">
            <AccountChips
              label="Pay the bill from"
              accountType={payType}
              accountId={payFrom}
              onChange={({ accountType, accountId }) => {
                setPayType(accountType);
                setPayFrom(accountId);
              }}
              bankAccounts={bankAccounts}
              wallets={wallets}
              currencySymbol={currencySymbol}
            />
          </div>
        </div>
      </div>
      {isEdit && confirmRemove && (
        <div className="inline-confirm" role="alertdialog" aria-label="Remove this card?" data-testid="card-remove-confirm">
          <span>Remove {card.name}? Its history is kept; it stops showing here.</span>
          <div className="inline-confirm-actions">
            <button type="button" className="btn-subtle" onClick={() => setConfirmRemove(false)}>Keep</button>
            <button
              type="button"
              className="btn-primary danger"
              disabled={removing}
              onClick={async () => {
                setRemoving(true);
                setError('');
                try {
                  await api.archiveCard(card.id);
                  onSaved?.();
                } catch (err) {
                  setError(err?.message || 'Could not remove the card.');
                  setConfirmRemove(false);
                } finally {
                  setRemoving(false);
                }
              }}
            >
              {removing ? 'Removing…' : 'Remove'}
            </button>
          </div>
        </div>
      )}
      {error && <div className="hl-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : (isEdit ? 'Save changes' : 'Add card')}</Button>
        {isEdit && !confirmRemove && (
          <button type="button" className="link-btn danger" onClick={() => setConfirmRemove(true)}>Remove card</button>
        )}
      </div>
    </form>
  );
}

/** Confirm a generated bill, editing it to match the bank's statement if needed. */
export function ConfirmBillForm({ card, statement, currencySymbol, onSaved }) {
  const [amount, setAmount] = useState(toMajorInput(statement.amount));
  const [minimum, setMinimum] = useState(toMajorInput(statement.minimumDue));
  const [dueDate, setDueDate] = useState(statement.dueDate);
  const [plannedDate, setPlannedDate] = useState(card.openBill?.recommendedPayDate || statement.dueDate);
  const [logDiff, setLogDiff] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const minor = toMinorUnits(amount || 0, 100);
  const diff = minor - (statement.computedAmount || 0);

  const payNextRef = React.useRef(false);

  const submit = async (e) => {
    e?.preventDefault?.();
    setError('');
    setSaving(true);
    const payNext = payNextRef.current;
    payNextRef.current = false;
    try {
      await api.confirmCardStatement(statement.id, {
        statementAmount: minor,
        minimumDue: minimum === '' ? null : toMinorUnits(minimum, 100),
        dueDate,
        plannedDate,
        logChargesDifference: diff !== 0 && logDiff
      });
      onSaved?.({ payNext });
    } catch (err) {
      setError(err?.message || 'Could not confirm the bill.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form autoComplete="off" className="hl-form" onSubmit={submit} data-testid="confirm-bill-form">
      <p className="hl-hint">
        Bill for {dayLabel(statement.cycleStart)} to {dayLabel(statement.cycleEnd)}. The app worked out{' '}
        <strong className="tabular-nums">{money(statement.computedAmount, currencySymbol)}</strong> from your card entries
        ({money(statement.newSpend, currencySymbol)} spent this cycle). Change it if your bank's statement says otherwise.
      </p>
      <div>
        <div className="sheet-group" role="group" aria-label="Bill">
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="cb-amount">Bill amount ({currencySymbol})</label>
            <input autoComplete="off" id="cb-amount" className="sheet-row-input tabular-nums" type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="cb-min">Minimum due (optional)</label>
            <input autoComplete="off" id="cb-min" className="sheet-row-input tabular-nums" type="number" min="0" step="0.01" inputMode="decimal" value={minimum} onChange={(e) => setMinimum(e.target.value)} />
          </div>
        </div>
        <p className="acct-form-note" data-testid="bill-difference">
          {diff === 0
            ? `Matches what the app worked out (${money(statement.computedAmount, currencySymbol)}).`
            : `${diff > 0 ? '+' : '−'}${money(Math.abs(diff), currencySymbol)} vs the app's ${money(statement.computedAmount, currencySymbol)}: ${diff > 0 ? 'fees or interest?' : 'cashback or a reversal?'}`}
        </p>
      </div>
      <div>
        <div className="sheet-group" role="group" aria-label="Dates">
          <div className="sheet-row">
            <span className="sheet-row-label">Due date</span>
            <div className="sheet-row-value">
              <DatePicker compact value={dueDate} onChange={setDueDate} minDate={statement.cycleEnd} required />
            </div>
          </div>
          <div className="sheet-row">
            <span className="sheet-row-label">Planned payment date</span>
            <div className="sheet-row-value">
              <DatePicker compact value={plannedDate} onChange={setPlannedDate} minDate={statement.cycleEnd} maxDate={dueDate} required />
            </div>
          </div>
        </div>
        <p className="acct-form-note">
          Recommended: {dayLabel(card.openBill?.recommendedPayDate || dueDate)} (adds to Planned transactions).
        </p>
      </div>
      {diff !== 0 && (
        <div className="settle-leftover" role="group" aria-label="The difference">
          <button
            type="button"
            className={`choice-card ${logDiff ? 'active' : ''}`}
            aria-pressed={logDiff}
            onClick={() => setLogDiff(true)}
          >
            <span className="choice-card-title">
              Log the {money(Math.abs(diff), currencySymbol)} difference as card {diff > 0 ? 'charges' : 'credit'}
            </span>
            <span className="choice-card-sub">{diff > 0 ? 'Fees or interest' : 'Cashback or a reversal'}, so the card matches the bank.</span>
          </button>
          <button
            type="button"
            className={`choice-card ${!logDiff ? 'active' : ''}`}
            aria-pressed={!logDiff}
            onClick={() => setLogDiff(false)}
          >
            <span className="choice-card-title">Just update the bill</span>
            <span className="choice-card-sub">Card entries stay as they are.</span>
          </button>
        </div>
      )}
      {error && <div className="hl-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Confirm bill'}</Button>
        <Button variant="ghost" type="submit" disabled={saving} onClick={() => { payNextRef.current = true; }}>
          Confirm &amp; pay
        </Button>
      </div>
    </form>
  );
}

/** Pay a bill in full, the minimum, or a custom amount, from a bank account or wallet. */
function PayBillForm({ card, bill, bankAccounts, wallets, currencySymbol, simulation = null, onSaved }) {
  const [choice, setChoice] = useState('full');
  const [custom, setCustom] = useState('');
  const fallbackPayer = bankAccounts.find((b) => b.isPrimary) || bankAccounts[0] || wallets[0] || null;
  const initialPayFrom = card.payFromAccountId || (fallbackPayer ? (fallbackPayer.id || fallbackPayer._id) : '');
  const [payType, setPayType] = useState(() => resolvePayFromType(initialPayFrom, bankAccounts, wallets));
  const [payFrom, setPayFrom] = useState(initialPayFrom);
  const today = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const [date, setDate] = useState(`${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const amount = choice === 'full' ? bill.remaining : (choice === 'minimum' ? Math.min(bill.remaining, bill.minimumDue || 0) : toMinorUnits(custom || 0, 100));

  const floorCheck = checkFloor(findCashAccount(payFrom, bankAccounts, wallets), amount, { simulation });

  const submit = async (e) => {
    e?.preventDefault?.();
    setError('');
    if (!amount || amount <= 0) return setError('Enter an amount to pay.');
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

  const options = [
    { key: 'full', label: `Full ${money(bill.remaining, currencySymbol)}` },
    ...(bill.minimumDue ? [{ key: 'minimum', label: `Minimum ${money(Math.min(bill.remaining, bill.minimumDue), currencySymbol)}` }] : []),
    { key: 'custom', label: 'Other amount' }
  ];

  return (
    <form autoComplete="off" className="hl-form" onSubmit={submit} data-testid="pay-bill-form">
      <p className="hl-hint">Paying moves money from your bank to the card. It isn't counted as spending again: the card purchases already were.</p>
      <div className="sheet-group" role="group" aria-label="Details">
        <div className="sheet-row sheet-row-stack">
          <span className="sheet-row-label">Amount</span>
          <div className="sheet-row-value">
            <div className="entry-pill-strip" role="radiogroup" aria-label="How much to pay">
              {options.map((o) => (
                <button key={o.key} type="button" role="radio" aria-checked={choice === o.key} className={`entry-choice-pill ${choice === o.key ? 'is-selected' : ''}`} onClick={() => setChoice(o.key)}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {choice === 'custom' && (
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="pb-amount">Other amount ({currencySymbol})</label>
            <input autoComplete="off" id="pb-amount" className="sheet-row-input tabular-nums" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" value={custom} onChange={(e) => setCustom(e.target.value)} />
          </div>
        )}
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
              simulation={simulation}
            />
          </div>
        </div>
        <div className="sheet-row">
          <span className="sheet-row-label">Date</span>
          <div className="sheet-row-value">
            <DatePicker compact value={date} onChange={setDate} required />
          </div>
        </div>
      </div>
      <FloorBreachNotice check={floorCheck} currencySymbol={currencySymbol} />
      {error && <div className="hl-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : anywayLabel(`Pay ${money(amount, currencySymbol)}`, floorCheck)}</Button>
      </div>
    </form>
  );
}

/**
 * Credit cards on the Accounts screen (ADR 0070): what is owed, this cycle, the
 * bill to confirm or pay, and the Card Payability Score with what to do about it.
 */
export function CardsPanel({
  bankAccounts = [],
  wallets = [],
  simulationCards = [],
  simulation = null,
  month = null,
  currencySymbol = '₹',
  isReviewMode = false,
  onChanged,
  // In the app, paying a bill opens the entry sheet's Move tab on this card (one payment form)
  onPayBill,
  // Bumped by the Accounts ＋ menu to open the add-card form
  addRequest = 0
}) {
  const [cards, setCards] = useState([]);
  const [modal, setModal] = useState(null); // { kind: 'add'|'edit'|'confirm'|'pay', card, statement?, bill? }
  const [loadError, setLoadError] = useState('');
  const [expanded, setExpanded] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await api.getCards({ year: month?.year, month: month?.month });
      const list = Array.isArray(res) ? res : [];
      setCards(list);
      setLoadError('');
      return list;
    } catch (err) {
      setLoadError(err?.message || 'Could not load cards.');
    }
  }, [month?.year, month?.month]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (addRequest) setModal({ kind: 'add' });
  }, [addRequest]);

  const simById = useMemo(() => {
    const map = {};
    (simulationCards || []).forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [simulationCards]);

  const scoreById = useMemo(() => {
    const m = {};
    (simulationCards || []).forEach((c) => {
      if (c?.id) m[c.id] = c.payability || null;
    });
    return m;
  }, [simulationCards]);

  const done = async (opts = {}) => {
    const confirmedCard = modal?.card;
    setModal(null);
    const list = await load();
    onChanged?.();
    // "Confirm & pay": go straight to paying the bill just confirmed
    if (opts?.payNext && confirmedCard) {
      const fresh = (list || []).find((c) => c.id === confirmedCard.id) || confirmedCard;
      if (fresh.openBill) {
        if (onPayBill) onPayBill(fresh, fresh.openBill);
        else setModal({ kind: 'pay', card: fresh, bill: fresh.openBill });
      }
    }
  };

  const modalTitle = {
    add: 'Add credit card',
    edit: 'Edit card',
    confirm: `Confirm ${modal?.card?.name} bill`,
    pay: `Pay ${modal?.card?.name} bill`
  }[modal?.kind];

  // One line per card for the collapsed row: the bill state matters more than the cycle days
  const rowCaption = (card) => {
    const bill = card.openBill;
    const draft = card.statements?.find((st) => st.id === bill?.statementId && st.isDraft);
    if (bill && draft) return { text: `Bill ready to check · due ${dayLabel(bill.dueDate)}`, tone: 'warn' };
    if (bill?.isOverdue) return { text: `Overdue since ${dayLabel(bill.dueDate)}`, tone: 'bad' };
    if (bill) return { text: `Bill ${money(bill.remaining, currencySymbol)} · due ${dayLabel(bill.dueDate)}`, tone: '' };
    return { text: `Next bill ${dayLabel(card.cycleEnd)}`, tone: '' };
  };

  return (
    <section className="acct-section cc-panel" aria-labelledby="cc-panel-title" data-testid="cards-panel">
      <h2 id="cc-panel-title" className="acct-section-title">Cards</h2>

      {loadError && <div className="hl-error" role="alert">{loadError}</div>}

      {!isReviewMode && cards.map((c) => {
        const draftStmt = c.statements?.find((st) => st.id === c.openBill?.statementId && st.isDraft);
        if (!draftStmt) return null;
        return (
          <div key={`draft-prompt-${c.id}`} className="acct-inset" style={{ marginBottom: 8, padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }} data-testid={`draft-bill-prompt-${c.id}`}>
            <span style={{ fontSize: 'var(--fs-xs)' }}>
              {`${c.name} bill date (${dayLabel(draftStmt.cycleEnd)}) passed — generate bill (${money(draftStmt.computedAmount, currencySymbol)})?`}
            </span>
            <Button type="button" size="sm" variant="primary" onClick={() => setModal({ kind: 'confirm', card: c, statement: draftStmt })}>
              Generate bill
            </Button>
          </div>
        );
      })}

      {cards.length === 0 ? (
        <div className="acct-inset acct-empty">
          {isReviewMode ? <span>No cards</span> : (
            <button type="button" className="acct-empty-add" onClick={() => setModal({ kind: 'add' })}>+ Add a credit card</button>
          )}
        </div>
      ) : (
        <MotionList version={cards.map((c) => `${c.id}:${c.name}~${c.outstanding}`).join('|')}>
        <ul className="acct-inset">
          {cards.map((card) => {
            const score = scoreById[card.id];
            const simCard = simById[card.id];
            const util = card.creditLimit > 0 ? Math.min(1, card.outstanding / card.creditLimit) : null;
            const draft = card.statements?.find((st) => st.id === card.openBill?.statementId && st.isDraft) || null;
            const bill = card.openBill;
            const isOpen = expanded === card.id;
            const caption = rowCaption(card);
            return (
              <li key={card.id} data-row={card.id} data-value={`${card.name}~${card.outstanding}`} className="cc-card">
                <button type="button" className="acct-row" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : card.id)}>
                  <span className="acct-row-icon credit" aria-hidden="true"><CreditCardIcon size={16} /></span>
                  <span className="acct-row-main">
                    <span className="acct-row-title">{card.name}</span>
                    <span className="acct-row-caption"><span className={`acct-row-caption-text ${caption.tone ? `tone-${caption.tone}` : ''}`}>{caption.text}</span></span>
                  </span>
                  <span className="acct-row-balance tabular-nums">{card.outstanding > 0 ? '−' : ''}{money(card.outstanding, currencySymbol)}</span>
                  <span className={`acct-row-chev${isOpen ? ' open' : ''}`} aria-hidden="true">›</span>
                </button>

                <Fold open={isOpen} reveal>
                  <div className="acct-row-body">
                    <div className="cc-owed">
                      <span className="cc-owed-label">Owed now</span>
                      <span className="cc-owed-value tabular-nums">{money(card.outstanding, currencySymbol)}</span>
                      {card.creditLimit > 0 && (
                        <span className="cc-owed-limit tabular-nums">of {money(card.creditLimit, currencySymbol)} limit</span>
                      )}
                    </div>
                    {util !== null && (
                      <div className={`cc-util ${util > 0.8 ? 'high' : (util > 0.5 ? 'mid' : '')}`} role="img" aria-label={`${Math.round(util * 100)}% of the limit used`}>
                        <div className="cc-util-fill" style={{ width: `${Math.round(util * 100)}%` }} />
                      </div>
                    )}

                    <dl className="cc-facts">
                      <div><dt>Spent this cycle</dt><dd className="tabular-nums">{money(card.unbilledSoFar, currencySymbol)}</dd></div>
                      <div><dt>Paid this cycle</dt><dd className="tabular-nums">{money(simCard?.paidInCycle || 0, currencySymbol)}</dd></div>
                      <div><dt>Next bill</dt><dd>{dayLabel(card.cycleEnd)}</dd></div>
                      <div><dt>That bill is due</dt><dd>{dayLabel(card.cycleDueDate)}</dd></div>
                    </dl>

                    {bill && draft && (
                      <div className="cc-banner" role="status">
                        <span>Bill ready: <strong className="tabular-nums">{money(bill.amount, currencySymbol)}</strong>, due {dayLabel(bill.dueDate)}. Check it against your bank.</span>
                        {!isReviewMode && <Button size="sm" variant="primary" onClick={() => setModal({ kind: 'confirm', card, statement: draft })}>Confirm</Button>}
                      </div>
                    )}
                    {bill && !draft && (
                      <div className={`cc-banner ${bill.isOverdue ? 'overdue' : ''}`} role="status">
                        <span>
                          {bill.isOverdue && <AlertTriangleIcon size={13} />}{' '}
                          {bill.isOverdue ? 'Overdue: ' : 'Bill due '}
                          <strong className="tabular-nums">{money(bill.remaining, currencySymbol)}</strong>
                          {bill.isOverdue ? ` since ${dayLabel(bill.dueDate)}` : ` by ${dayLabel(bill.dueDate)}`}
                          {bill.minimumDue ? ` (minimum ${money(Math.min(bill.minimumDue, bill.remaining), currencySymbol)})` : ''}
                        </span>
                        {!isReviewMode && <Button size="sm" variant="primary" onClick={() => (onPayBill ? onPayBill(card, bill) : setModal({ kind: 'pay', card, bill }))}>Pay bill</Button>}
                      </div>
                    )}

                    {score && (
                      <div className={`cc-payability tone-${BAND_TONE[score.band] || 'good'}`}>
                        <ScoreRing score={score.score} band={score.band} label={score.bandLabel} />
                        <div className="cc-payability-text">
                          <span className="cc-payability-band">Payability: {score.bandLabel}</span>
                          <p>{score.statement}</p>
                        </div>
                      </div>
                    )}

                    {!isReviewMode && (
                      <div className="acct-row-actions">
                        <Button size="sm" icon={<EditIcon size={13} />} onClick={() => setModal({ kind: 'edit', card })} aria-label={`Edit ${card.name}`}>Edit card</Button>
                      </div>
                    )}
                  </div>
                </Fold>
              </li>
            );
          })}
        </ul>
        </MotionList>
      )}
      <p className="acct-section-foot">Card spending counts on the day you swipe. Paying the bill moves money from your bank and isn&rsquo;t counted again.</p>

      <AnimatedModal isOpen={Boolean(modal)} onClose={() => setModal(null)} dataTestId="card-modal" title={modalTitle}>
        {modal?.kind === 'add' && (
          <CardForm bankAccounts={bankAccounts} wallets={wallets} currencySymbol={currencySymbol} onSaved={done} />
        )}
        {modal?.kind === 'edit' && (
          <CardForm card={modal.card} bankAccounts={bankAccounts} wallets={wallets} currencySymbol={currencySymbol} onSaved={done} />
        )}
        {modal?.kind === 'confirm' && (
          <ConfirmBillForm card={modal.card} statement={modal.statement} currencySymbol={currencySymbol} onSaved={done} />
        )}
        {modal?.kind === 'pay' && (
          <PayBillForm card={modal.card} bill={modal.bill} bankAccounts={bankAccounts} wallets={wallets} currencySymbol={currencySymbol} simulation={simulation} onSaved={done} />
        )}
      </AnimatedModal>
    </section>
  );
}
