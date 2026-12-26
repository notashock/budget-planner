import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { api } from '../api.js';
import { AnimatedModal } from './AnimatedModal.jsx';
import { Button } from './ui/Button.jsx';
import { PayBillForm } from './PayBillForm.jsx';

const ConfirmBillForm = lazy(() => import('./CardsPanel.jsx').then((m) => ({ default: m.ConfirmBillForm })));

const FIRST_BILLS = 4;

const day = (iso) => formatDisplayDate(iso, false);

/** Loads again when `version` changes, keeping what is shown until the answer comes. */
function useLoaded(load, version) {
  const [state, setState] = useState({ data: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    load()
      .then((data) => { if (live) setState({ data, failed: false }); })
      .catch(() => { if (live) setState((s) => ({ ...s, failed: !s.data })); });
    return () => { live = false; };
  }, [load, version, attempt]);
  return { ...state, retry: () => { setState({ data: null, failed: false }); setAttempt((n) => n + 1); } };
}

/** Where a bill stands, in a word or two. */
export function billStatus(bill) {
  if (bill.state === 'draft') return { text: `Ready to check · due ${day(bill.dueDate)}`, tone: 'warn' };
  if (bill.state === 'overdue') return { text: `Overdue since ${day(bill.dueDate)}`, tone: 'bad' };
  if (bill.state === 'partial') return { text: `Part paid · due ${day(bill.dueDate)}`, tone: '' };
  if (bill.state === 'paid') return { text: bill.paidLate ? 'Paid late' : 'Paid', tone: 'good' };
  if (bill.state === 'carried') return { text: 'Moved to next bill', tone: '' };
  return { text: `Due ${day(bill.dueDate)}`, tone: '' };
}

/** A card's bills, newest first: the one to pay with its action, then the ones before it. */
export function CardBills({ card, version, currencySymbol = '₹', isReviewMode = false, bankAccounts, wallets, simulation, onChanged }) {
  const load = useCallback(() => api.getCard(card.id), [card.id]);
  const { data, failed, retry } = useLoaded(load, version);
  const [showAll, setShowAll] = useState(false);
  const [sheet, setSheet] = useState(null); // { kind: 'confirm', statement } or { kind: 'pay', bill }
  const money = (v) => formatCurrencyWhole(v || 0, currencySymbol);

  const bills = (data?.statements || []).filter((b) => b.amount > 0);
  const shown = showAll ? bills : bills.slice(0, FIRST_BILLS);
  const due = data?.openBill;

  const saved = async ({ payNext } = {}) => {
    // "Confirm & pay" goes straight to paying the bill just confirmed
    const next = payNext ? await load().catch(() => null) : null;
    setSheet(next?.openBill ? { kind: 'pay', bill: next.openBill } : null);
    retry();
    onChanged?.();
  };

  return (
    <section className="summary-card plan-insight-card" aria-labelledby="card-bills-title" data-testid="card-bills">
      <div className="pic-head">
        <h3 id="card-bills-title" className="pic-title">Bills</h3>
        {due && <span className="pic-total tabular-nums">{money(due.remaining)}</span>}
      </div>
      {failed && (
        <div className="bd-day-note" role="alert">
          Could not load bills.
          <Button size="sm" onClick={retry}>Retry</Button>
        </div>
      )}
      {data && bills.length === 0 && <div className="bd-day-note">No bills yet</div>}
      {shown.length > 0 && (
        <ul className="upcoming-list">
          {shown.map((bill) => {
            const status = billStatus(bill);
            const isDue = bill.id === due?.statementId;
            return (
              <li key={bill.id} className="upcoming-row">
                <span className="upcoming-main">
                  <span className="upcoming-name">{`${day(bill.cycleStart)} – ${day(bill.cycleEnd)}`}</span>
                  <span className={`upcoming-when ${status.tone ? `pcard-${status.tone}` : ''}`}>{status.text}</span>
                </span>
                <span className="pcard-figures tabular-nums">
                  <span className="upcoming-amount">{money(bill.amount)}</span>
                  {bill.paid > 0 && bill.remaining > 0 && <span className="upcoming-when">{money(bill.paid)} paid</span>}
                </span>
                {isDue && !isReviewMode && (
                  <Button size="sm" variant="primary" onClick={() => setSheet(due.isDraft ? { kind: 'confirm', statement: bill } : { kind: 'pay', bill: due })}>
                    {due.isDraft ? 'Confirm' : 'Pay bill'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {bills.length > shown.length && <Button size="sm" onClick={() => setShowAll(true)}>{`Show all ${bills.length}`}</Button>}

      <AnimatedModal isOpen={Boolean(sheet)} onClose={() => setSheet(null)} dataTestId="card-bill-modal" title={sheet?.kind === 'confirm' ? `Confirm ${card.name} bill` : 'Pay bill'}>
        {sheet?.kind === 'confirm' && (
          <Suspense fallback={null}>
            <ConfirmBillForm card={data || card} statement={sheet.statement} currencySymbol={currencySymbol} onSaved={saved} />
          </Suspense>
        )}
        {sheet?.kind === 'pay' && (
          <PayBillForm card={{ ...card, ...data }} bill={sheet.bill} bankAccounts={bankAccounts} wallets={wallets} currencySymbol={currencySymbol} simulation={simulation} onSaved={saved} />
        )}
      </AnimatedModal>
    </section>
  );
}
