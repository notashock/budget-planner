import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HOLDING_TYPES, formatCurrency, splitSale, toMinorUnits } from '@budget/engine';
import { api } from '../api.js';
import { AccountChips } from './AccountChips.jsx';
import { DatePicker } from './DatePicker.jsx';
import { FloorBreachNotice, anywayLabel } from './FloorBreachNotice.jsx';
import { holdingTypeLabel } from './HoldingForm.jsx';
import { Switch } from './ui/Switch.jsx';
import { checkFloor, findCashAccount } from '../utils/floorCheck.js';
import { localTodayIso } from '../utils/localDate.js';

/**
 * Investments and assets in the entry sheet (ADR 0101). Each action but the last is money that moved:
 * bought, sold, or paid out by what is owned. "Already own" adds something bought before, with no entry.
 * The Android copy is modals/invest_form.dart.
 */
export const INVEST_ACTIONS = [
  { key: 'buy', label: 'Bought', account: 'Paid from' },
  { key: 'sell', label: 'Sold', account: 'Into' },
  { key: 'payout', label: 'Paid me', account: 'Into' },
  { key: 'own', label: 'Already own' }
];

const NEW = '__new__';
const FIELD = { autoComplete: 'off', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other' };
const idOf = (a) => String(a?.id || a?._id || '');
const typed = (minor) => (minor ? String(minor / 100) : '');
const minorOf = (text) => toMinorUnits(text || 0, 100);

/** What can be bought, by kind; the type says which kind it is. */
const TYPES = ['investment', 'asset'].flatMap((kind) => HOLDING_TYPES[kind].map((type) => ({
  key: `${kind}:${type}`, kind, type, label: type === 'other' ? `Other ${kind}` : holdingTypeLabel(type)
})));

function Chips({ label, options, value, onChange, testId }) {
  return (
    <div className="entry-pill-strip" role="radiogroup" aria-label={label} data-testid={testId}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on}
            className={`entry-choice-pill ${o.isQuiet ? 'is-quiet' : ''} ${on ? 'is-selected' : ''}`} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div className="sheet-row sheet-row-stack">
      <span className="sheet-row-label">{label}</span>
      <div className="sheet-row-value">{children}</div>
    </div>
  );
}

export function InvestForm({
  bankAccounts = [], wallets = [], creditCards = [], currencySymbol = '₹', month = null, simulation = null, accountSimulations = {},
  // { action, holdingId, kind } to start on
  preset = null,
  // The entry being edited: one of a holding's, or a plain spend to put into one
  entry = null,
  // Carried over from the sheet's other forms
  initialValues = null,
  onValuesChange,
  onSaved,
  onDelete = null
}) {
  const [page, setPage] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [action, setAction] = useState(preset?.action || 'buy');
  const [holdingId, setHoldingId] = useState(preset?.holdingId || '');
  const [typeKey, setTypeKey] = useState(preset?.kind === 'asset' ? 'asset:property' : 'investment:mutual_fund');
  const [name, setName] = useState(entry && !entry.holdingId ? entry.name || entry.title || '' : '');
  const [amount, setAmount] = useState(initialValues?.amount ?? '');
  const [paid, setPaid] = useState('');
  const [isAll, setIsAll] = useState(false);
  const [includesLogged, setIncludesLogged] = useState(null);
  const [note, setNote] = useState(initialValues?.note ?? '');
  const [date, setDate] = useState(initialValues?.date || localTodayIso());
  const [account, setAccount] = useState({ type: initialValues?.accountType || 'bank', id: initialValues?.accountId || '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    onValuesChange?.({ amount, date, note, accountType: account.type, accountId: account.id });
  }, [amount, date, note, account]); // eslint-disable-line react-hooks/exhaustive-deps

  const entryId = entry ? idOf(entry) : null;
  useEffect(() => {
    let alive = true;
    api.getWealth().then((wealth) => {
      if (!alive) return;
      setPage(wealth);
      const all = [...wealth.holdings, ...(wealth.pastHoldings || [])];
      const owner = entryId && all.find((h) => h.moves.some((m) => m.ids.includes(entryId)));
      if (!owner) return;
      // A sale is shown whole, whichever of its two entries was opened
      const move = owner.moves.find((m) => m.ids.includes(entryId));
      setAction(move.action);
      setHoldingId(owner.id);
      setAmount(typed(move.amount));
      setDate(move.date);
      setNote(move.note || '');
      setIsAll(move.closes);
    }).catch(() => { if (alive) setLoadError('Could not load your investments. Close and try again.'); });
    return () => { alive = false; };
  }, [entryId]);

  const owned = useMemo(() => {
    if (!page) return [];
    const open = page.holdings.filter((h) => h.kind !== 'loan');
    // The sale being edited may be what closed it
    const own = entryId && (page.pastHoldings || []).filter((h) => h.moves.some((m) => m.ids.includes(entryId)));
    return own ? [...open, ...own] : open;
  }, [page, entryId]);

  const isNew = action === 'own' || (action === 'buy' && (holdingId === NEW || !owned.some((h) => h.id === holdingId)));
  const holding = isNew ? null : owned.find((h) => h.id === holdingId) || owned[0] || null;
  const picked = TYPES.find((t) => t.key === typeKey);
  const current = INVEST_ACTIONS.find((a) => a.key === action);
  const minor = minorOf(amount);
  const money = (v) => formatCurrency(v, currencySymbol, 100, { decimals: 0 });

  // As it was before the sale being edited
  const before = useMemo(() => {
    if (!holding) return null;
    const edited = entryId && holding.moves.find((m) => m.action === 'sell' && m.ids.includes(entryId));
    if (!edited) return holding;
    return { value: holding.value + edited.amount, inIt: holding.inIt === null ? null : holding.inIt + edited.amount - edited.gain };
  }, [holding, entryId]);
  const isSale = action === 'sell' && before && before.inIt !== null && minor > 0;
  const gain = !isSale ? 0 : isAll ? minor - before.inIt : splitSale(before, minor).gain;

  const logged = page?.sheet.loggedInvestments || 0;
  const offersLogged = action === 'own' && picked.kind === 'investment' && logged > 0;
  const takesLogged = offersLogged && (includesLogged ?? !page.holdings.some((h) => h.includesLogged));

  const noAccounts = bankAccounts.length + wallets.length + creditCards.length === 0;
  const cards = action === 'buy' ? creditCards : [];
  const accounts = [...bankAccounts.map((a) => ['bank', a]), ...wallets.map((a) => ['wallet', a]), ...cards.map((a) => ['credit_card', a])];
  // Money can't come into a card
  const [accountType, accountId] = accounts.some(([type, a]) => type === account.type && idOf(a) === String(account.id))
    ? [account.type, account.id]
    : [accounts[0]?.[0] || 'bank', idOf(accounts[0]?.[1])];
  const floorCheck = action === 'buy' && !entry
    ? checkFloor(findCashAccount(accountId, bankAccounts, wallets), minor, { simulation, accountSimulations })
    : null;

  const run = async (save) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await save();
    } catch (err) {
      setError(err?.message || 'Could not save. Please try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    if (action === 'own' ? amount === '' || minor < 0 : !(minor > 0)) return setError('Enter an amount above zero.');
    if (isNew && !name.trim()) return setError('Give it a name.');
    if (!isNew && !holding) return setError('Add what you own first.');
    const described = { kind: picked.kind, type: picked.type, name: name.trim() };
    return run(async () => {
      if (action === 'own') {
        onSaved?.(await api.addHolding({
          ...described, value: minor, ...(paid !== '' && { putIn: minorOf(paid) }), ...(takesLogged && { includesLogged: true })
        }), { action, amount: minor, name: described.name });
        return;
      }
      const body = {
        action, amount: minor, date, accountId, note: note.trim(),
        ...(!entry && month?.year && { year: month.year, month: month.month }),
        ...(isNew ? { holding: described } : { holdingId: holding.id }),
        ...(action === 'sell' && { closes: isAll })
      };
      const saved = entry ? await api.updateHoldingMove(entryId, body) : await api.addHoldingMove(body);
      const movesIn = (wealth) => [...wealth.holdings, ...(wealth.pastHoldings || [])].flatMap((h) => h.moves);
      const known = new Set(page ? movesIn(page).map((m) => m.id) : null);
      // `entryId` lets the message offer Undo
      const added = !entry && page ? movesIn(saved).find((m) => !known.has(m.id)) : null;
      onSaved?.(saved, { action, amount: minor, name: isNew ? described.name : holding.name, entryId: added?.id });
    });
  };

  const today = localTodayIso();
  const dayBefore = new Date();
  dayBefore.setDate(dayBefore.getDate() - 1);
  const yesterday = localTodayIso(dayBefore);
  const choices = [...owned.map((h) => ({ value: h.id, label: h.name })), ...(action === 'buy' ? [{ value: NEW, label: '+ New', isQuiet: true }] : [])];
  // What happened to a saved entry can't change
  const actions = entry ? INVEST_ACTIONS.filter((a) => a.key === action) : INVEST_ACTIONS;
  const fillAll = action === 'sell' && before?.value > 0;

  return (
    <form autoComplete="off" className="entry-stack" onSubmit={submit} data-testid="invest-form">
      <div className="modal-form-scroll-body hl-form hl-flow">
        <div className="form-group entry-box-3">
          <div className="entry-row-3"><label className="form-label entry-box-3" htmlFor="invest-amount">{action === 'own' ? 'Worth now' : 'Amount'} ({currencySymbol})</label></div>
          <div className={`modal-amount-dock ${action === 'sell' || action === 'payout' ? 'is-positive' : 'is-transfer'}`}>
            <span className="modal-amount-prefix">{currencySymbol}</span>
            <input {...FIELD} id="invest-amount" className="tabular-nums modal-amount-input entry-text" type="number" inputMode="decimal" min="0" step="0.01"
              placeholder="0.00" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
            {fillAll && (
              <button type="button" className="hl-fill" onClick={() => { setAmount(typed(before.value)); setIsAll(true); }}>All {money(before.value)}</button>
            )}
          </div>
        </div>

        <div className="sheet-group" role="group" aria-label="Details">
          <Row label="What happened">
            <Chips label="What happened" testId="invest-action" options={actions.map((a) => ({ value: a.key, label: a.label }))} value={action}
              onChange={(next) => { setAction(next); setIsAll(false); setError(''); }} />
          </Row>
          {action !== 'own' && (choices.length > 1 || !isNew) && (
            <Row label="Which">
              {choices.length === 0 ? <p className="hl-hint">{page ? 'Nothing added yet' : 'Loading…'}</p> : (
                <Chips label="Which" testId="invest-holding" options={choices} value={isNew ? NEW : holding?.id}
                  onChange={(next) => { setHoldingId(next); setIsAll(false); }} />
              )}
            </Row>
          )}
          {isNew && (
            <>
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="invest-name">Name</label>
                <input {...FIELD} id="invest-name" className="sheet-row-input" maxLength={60}
                  placeholder={picked.kind === 'asset' ? 'e.g. Flat, car' : 'e.g. Index fund'} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <Row label="Type">
                <Chips label="Type" testId="invest-type" options={TYPES.map((t) => ({ value: t.key, label: t.label }))} value={typeKey} onChange={setTypeKey} />
              </Row>
            </>
          )}
          {action === 'own' && (
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="invest-paid">You paid ({currencySymbol})</label>
              <input {...FIELD} id="invest-paid" className="sheet-row-input tabular-nums" type="number" inputMode="decimal" min="0" step="0.01"
                placeholder="Optional" value={paid} onChange={(e) => setPaid(e.target.value)} />
            </div>
          )}
          {offersLogged && (
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="invest-logged">Includes {money(logged)} logged</label>
              <div className="sheet-row-value">
                <Switch id="invest-logged" label="Includes logged investments" checked={takesLogged} onChange={setIncludesLogged} />
              </div>
            </div>
          )}
          {action === 'sell' && holding && (
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="invest-all">Sold all of it</label>
              <div className="sheet-row-value"><Switch id="invest-all" label="Sold all of it" checked={isAll} onChange={setIsAll} /></div>
            </div>
          )}
          {gain !== 0 && (
            <div className="sheet-row" data-testid="invest-gain">
              <span className="sheet-row-label">{gain > 0 ? 'Gain' : 'Loss'}</span>
              <span className="sheet-row-value tabular-nums">{money(Math.abs(gain))}</span>
            </div>
          )}
          {action !== 'own' && (
            <>
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="invest-note">Note</label>
                <input {...FIELD} id="invest-note" className="sheet-row-input" maxLength={200} placeholder="Optional note" value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <Row label={current.account}>
                {noAccounts ? <p className="hl-hint">Add a bank account or wallet first.</p> : (
                  <AccountChips label={current.account} dataTestId="invest-account" accountType={accountType} accountId={accountId}
                    onChange={({ accountType: type, accountId: id }) => setAccount({ type, id })}
                    bankAccounts={bankAccounts} wallets={wallets} creditCards={cards} currencySymbol={currencySymbol}
                    simulation={simulation} accountSimulations={accountSimulations} />
                )}
              </Row>
              <Row label="When">
                <div className="entry-when-row">
                  <Chips label="When" options={[{ value: today, label: 'Today' }, { value: yesterday, label: 'Yesterday' }]} value={date} onChange={setDate} />
                  <DatePicker compact value={date} onChange={setDate} month={entry ? null : month} maxDate={today} required />
                </div>
              </Row>
            </>
          )}
        </div>
        <FloorBreachNotice check={floorCheck} currencySymbol={currencySymbol} />
        {onDelete && entry?.holdingId && (confirmDelete ? (
          <div className="inline-confirm" role="alertdialog" aria-label="Delete this entry?">
            <span>Delete this entry? This can&rsquo;t be undone.</span>
            <div className="inline-confirm-actions">
              <button type="button" className="btn-subtle" onClick={() => setConfirmDelete(false)}>Keep</button>
              <button type="button" className="btn-primary danger" disabled={saving} onClick={() => run(onDelete)}>Delete</button>
            </div>
          </div>
        ) : (
          <div className="edit-summary-actions"><button type="button" className="link-btn danger" onClick={() => setConfirmDelete(true)}>Delete</button></div>
        ))}
      </div>
      <div className="entry-sticky-footer">
        {(error || loadError) && <div className="hl-error" role="alert">{error || loadError}</div>}
        <div className="modal-footer-row">
          <div />
          <button type="submit" className="btn-primary entry-submit" disabled={saving || (!page && action !== 'buy' && action !== 'own') || (entry && !page) || (action !== 'own' && noAccounts)}>
            {saving ? 'Saving…' : anywayLabel(entry ? 'Save' : 'Add', floorCheck)}
          </button>
        </div>
      </div>
    </form>
  );
}
