import React, { useEffect, useMemo, useState } from 'react';
import { formatCurrency, formatDisplayDate, toMinorUnits } from '@budget/engine';
import { api } from '../api.js';
import { CustomSelect } from './CustomSelect.jsx';
import { DatePicker } from './DatePicker.jsx';
import { ArrowRightLeftIcon, CreditCardIcon, MailIcon, SmartphoneIcon } from './Icons.jsx';
import { PlaceField } from './PlaceField.jsx';
import { Amount } from './ui/Amount.jsx';
import { Button } from './ui/Button.jsx';
import { ListGroup, ListRow } from './ui/ListRow.jsx';
import { Sheet } from './ui/Sheet.jsx';
import { Switcher } from './ui/Switcher.jsx';
import { PLACE_REQUIRED, SPEND_CATEGORIES, placePayload } from './UnifiedEntryModal.jsx';
import { localCategoryUses, rankCategories, rememberCategoryUse, tidyCategory, usesFromTransactions } from '../utils/categoryBook.js';
import { recentPlaces } from '../utils/places.js';

const KINDS = {
  debit: [{ value: 'spend', label: 'Spend' }, { value: 'transfer', label: 'Transfer' }],
  credit: [{ value: 'income', label: 'Income' }, { value: 'refund', label: 'Refund' }, { value: 'transfer', label: 'Transfer' }]
};
const INCOME_CATEGORY = 'Income';
const OTHER = 'Other';

const idOf = (a) => String(a.id || a._id);
const labelOf = (a) => `${a.name}${a.accountNumberMasked ? ` (••••${a.accountNumberMasked.replace(/\D/g, '').slice(-4)})` : ''}`;
const isForeign = (d) => (d.currency || 'INR') !== 'INR';
const moneyOf = (d) => (isForeign(d) ? `${d.currency} ${(d.amount / 100).toFixed(2)}` : formatCurrency(d.amount, '₹', 100, { decimals: 'auto' }));
const sourceOf = (d) => [d.bankCode, d.instrument === 'card' && 'card', d.last4 && `••${d.last4}`].filter(Boolean).join(' ');

function Pills({ label, options, value, onChange }) {
  return (
    <div className="entry-pill-strip" role="radiogroup" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} type="button" role="radio" aria-checked={value === key}
          className={`entry-choice-pill${value === key ? ' is-selected' : ''}`} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Row({ label, stack = false, children }) {
  return (
    <div className={`sheet-row${stack ? ' sheet-row-stack' : ''}`}>
      <span className="sheet-row-label">{label}</span>
      <div className="sheet-row-value">{children}</div>
    </div>
  );
}

/** One detected payment, filled in from the bank's message, to check before it is logged. */
function Preview({ detection: d, accounts, transactions, onDone, onBack }) {
  const debit = d.direction === 'debit';
  const [kind, setKind] = useState(d.isTransfer && d.otherAccountId ? 'transfer' : d.suggestedKind || KINDS[d.direction][0].value);
  const [name, setName] = useState(d.suggestedNote || d.counterparty || '');
  const [amount, setAmount] = useState(isForeign(d) ? '' : String(d.amount / 100));
  const [accountId, setAccountId] = useState([d.accountId, d.suggestedAccountId].find((id) => accounts.some((a) => idOf(a) === id)) || '');
  const [otherAccountId, setOtherAccountId] = useState(d.otherAccountId || d.suggestedOtherAccountId || '');
  const [date, setDate] = useState(d.txnDate);
  const [category, setCategory] = useState(d.suggestedCategory || '');
  const [customCategory, setCustomCategory] = useState('');
  const [place, setPlace] = useState({ name: '', lat: null, lng: null });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const categories = useMemo(() => {
    const ranked = rankCategories({ uses: [...usesFromTransactions(transactions), ...localCategoryUses()], defaults: SPEND_CATEGORIES, top: 7 }).top;
    return [...new Set([...(d.suggestedCategory ? [d.suggestedCategory] : []), ...ranked, OTHER])].map((c) => [c, c]);
  }, [transactions, d.suggestedCategory]);
  const places = useMemo(() => recentPlaces(transactions, 50), [transactions]);
  const accountOptions = accounts.map((a) => ({ value: idOf(a), label: labelOf(a) }));
  // The phone knew where it was when the SMS came in: the server names that place
  const hasPlace = d.locationLat != null && d.locationLng != null;

  const run = async (action, message) => {
    setError('');
    setBusy(true);
    try {
      await action();
      onDone(d, message);
    } catch (err) {
      // Answered on the phone meanwhile: nothing left to do here
      if (err?.code === 'DETECTION_ALREADY_ANSWERED') return onDone(d, 'Already answered');
      setError(err?.message || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    const minor = Math.round(toMinorUnits(amount || 0, 100));
    const picked = category === OTHER && customCategory.trim() ? tidyCategory(customCategory) : category;
    if (!(minor > 0)) return setError(isForeign(d) ? 'Enter the amount in rupees.' : 'Enter an amount.');
    if (!accountId) return setError('Choose the account.');
    if (kind === 'transfer' && !otherAccountId) return setError('Choose the other account.');
    if (kind === 'transfer' && otherAccountId === accountId) return setError('Choose two different accounts.');
    if (kind === 'spend' && !picked) return setError('Choose a category.');
    if (kind !== 'transfer' && !hasPlace && !place.name.trim()) return setError(PLACE_REQUIRED);
    return run(async () => {
      await api.confirmDetection(d.id, {
        as: kind,
        amount: minor,
        accountId,
        date,
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(kind === 'spend' ? { category: picked } : {}),
        ...(kind === 'income' ? { category: INCOME_CATEGORY } : {}),
        ...(kind === 'transfer' ? { otherAccountId } : place.name.trim() ? placePayload(place) : {})
      });
      if (kind === 'spend') rememberCategoryUse('spend', picked);
    }, kind === 'transfer' ? 'Logged as a transfer' : 'Logged');
  };

  return (
    <form className="form-stack detected-preview" autoComplete="off" onSubmit={submit} data-testid="detected-preview">
      {d.snippet && <blockquote className="detected-message">{d.snippet}</blockquote>}
      <Switcher label="Type" options={KINDS[d.direction]} value={kind} onChange={setKind} />
      <div className="sheet-group">
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="detected-amount">{isForeign(d) ? `${moneyOf(d)} in ₹` : 'Amount'}</label>
          <input id="detected-amount" className="sheet-row-input tabular-nums" type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="detected-name">{debit ? 'Paid to' : 'From'}</label>
          <input id="detected-name" className="sheet-row-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Row label={debit ? 'Paid from' : 'Into'} stack>
          <CustomSelect dataTestId="detected-account" placeholder="Choose an account" options={accountOptions} value={accountId} onChange={(e) => setAccountId(e.target.value)} />
        </Row>
        {kind === 'transfer' && (
          <Row label={debit ? 'Moved to' : 'Moved from'} stack>
            <CustomSelect dataTestId="detected-other-account" placeholder="Choose an account" options={accountOptions.filter((o) => o.value !== accountId)} value={otherAccountId} onChange={(e) => setOtherAccountId(e.target.value)} />
          </Row>
        )}
        <Row label="Date"><DatePicker compact value={date} onChange={setDate} required /></Row>
        {kind !== 'transfer' && !hasPlace && (
          <Row label="Place" stack><PlaceField value={place} onChange={setPlace} recent={places} required /></Row>
        )}
      </div>
      {kind === 'spend' && (
        <>
          <Pills label="Category" options={categories} value={category} onChange={setCategory} />
          {category === OTHER && (
            <div className="sheet-group">
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="detected-category">Category</label>
                <input id="detected-category" className="sheet-row-input" maxLength={40} placeholder={OTHER} value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} />
              </div>
            </div>
          )}
        </>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Log'}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => run(() => api.ignoreDetection(d.id), 'Ignored')}>Ignore</Button>
        <Button variant="ghost" disabled={busy} onClick={onBack}>Back to the list</Button>
      </div>
    </form>
  );
}

/** The mailbox bank emails are read from: connect it, connect it again, or stop. */
function GmailRow({ gmail, onDisconnect, onError }) {
  const [busy, setBusy] = useState(false);
  const run = async (action) => {
    setBusy(true);
    onError('');
    try {
      await action();
    } catch (err) {
      onError(err?.message || 'Could not reach Gmail. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  // The page leaves for Google and comes back to /?gmail=connected
  const connect = () => run(async () => {
    const { url } = await api.connectGmail();
    window.location.assign(url);
  });

  return (
    <ListGroup>
      <ListRow
        role="listitem"
        leading={<MailIcon size={16} />}
        title={gmail.connected ? gmail.email : 'Gmail'}
        caption={gmail.needsReconnect ? 'Not connected any more' : null}
        trailing={(
          <span className="detected-gmail-actions">
            {(!gmail.connected || gmail.needsReconnect) && (
              <Button size="sm" disabled={busy} onClick={connect}>{gmail.connected ? 'Reconnect' : 'Connect'}</Button>
            )}
            {gmail.connected && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(onDisconnect)}>Disconnect</Button>}
          </span>
        )}
      />
    </ListGroup>
  );
}

function Inbox({ accounts, transactions, onLogged, onNotice }) {
  const [list, setList] = useState(null);
  const [gmail, setGmail] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    let alive = true;
    const show = async () => {
      const { detections } = await api.getDetections();
      if (alive) setList(detections);
    };
    const load = async () => {
      const [status] = await Promise.all([api.getGmail(), show()]);
      if (!alive) return;
      setGmail(status);
      if (!status.connected || status.needsReconnect) return;
      // What is already waiting shows at once; new mail joins it when Gmail answers
      setChecking(true);
      try {
        const { added, ...after } = await api.syncGmail();
        if (alive) setGmail(after);
        if (added) await show();
      } finally {
        if (alive) setChecking(false);
      }
    };
    load().catch((err) => { if (alive) setError(err?.message || 'Could not load detected transactions.'); });
    return () => { alive = false; };
  }, []);

  const open = list?.find((d) => d.id === openId);
  if (open) {
    return (
      <Preview
        key={open.id}
        detection={open}
        accounts={accounts}
        transactions={transactions}
        onBack={() => setOpenId(null)}
        onDone={(d, message) => {
          setList((all) => all.filter((x) => x.id !== d.id));
          setOpenId(null);
          onNotice(message);
          if (message !== 'Ignored') onLogged();
        }}
      />
    );
  }

  return (
    <div className="form-stack">
      {gmail && (gmail.available || gmail.connected) && (
        <GmailRow
          gmail={gmail}
          onError={setError}
          onDisconnect={async () => setGmail(await api.disconnectGmail())}
        />
      )}
      {error && <div className="form-error" role="alert">{error}</div>}
      {(checking || (!list && !error)) && <p className="field-hint" role="status">{checking ? 'Checking email…' : 'Loading…'}</p>}
      {list?.length === 0 && !checking && <p className="detected-empty">All caught up</p>}
      {list?.length > 0 && (
        <ListGroup aria-label="Detected transactions">
          {list.map((d) => (
            <ListRow
              key={d.id}
              role="listitem"
              leading={d.isTransfer ? <ArrowRightLeftIcon size={16} /> : d.instrument === 'card' ? <CreditCardIcon size={16} /> : d.source === 'gmail' ? <MailIcon size={16} /> : <SmartphoneIcon size={16} />}
              title={d.suggestedNote || d.counterparty || (d.direction === 'debit' ? 'Debit' : 'Credit')}
              caption={[sourceOf(d), formatDisplayDate(d.txnDate, false)].filter(Boolean).join(' · ')}
              value={isForeign(d) ? moneyOf(d) : <Amount mode="detail" value={d.direction === 'debit' ? -d.amount : d.amount} signed={d.direction === 'credit'} />}
              onClick={() => setOpenId(d.id)}
            />
          ))}
        </ListGroup>
      )}
    </div>
  );
}

/**
 * Payments read from bank SMS and bank emails, waiting to be checked. Nothing here is
 * in the budget until it is logged (ADR 0078, 0105).
 */
export function DetectedSheet({ isOpen, onClose, bankAccounts = [], wallets = [], creditCards = [], ...props }) {
  const accounts = [...bankAccounts, ...wallets, ...creditCards];
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title="Detected transactions" cancelLabel="Close" maxWidth="480px" dataTestId="detected-sheet">
      {isOpen && <Inbox accounts={accounts} {...props} />}
    </Sheet>
  );
}
