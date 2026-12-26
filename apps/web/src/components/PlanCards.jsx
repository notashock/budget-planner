import React from 'react';
import { formatCurrencyWhole, formatDisplayDate } from '@budget/engine';
import { ChevronRightIcon, CreditCardIcon } from './Icons.jsx';

const day = (iso) => formatDisplayDate(iso, false);

/** The one thing to know about a card now: its bill, or when the next one comes. */
export function cardStatus(card, currencySymbol = '₹') {
  const bill = card.openBill;
  if (bill?.isDraft) return { text: `Bill ready to check · due ${day(bill.dueDate)}`, tone: 'warn' };
  if (bill?.isOverdue) return { text: `Overdue since ${day(bill.dueDate)}`, tone: 'bad' };
  if (bill) return { text: `Bill ${formatCurrencyWhole(bill.remaining, currencySymbol)} · due ${day(bill.dueDate)}`, tone: '' };
  const next = card.nextStatementDate || card.cycleEnd;
  return { text: next ? `Next bill ${day(next)}` : '', tone: '' };
}

/** The pill's bar, as a bank's shows what is above its minimum: here, the limit left. */
export function cardHeadroom(card) {
  if (!(card.creditLimit > 0)) return null;
  const amount = card.creditLimit - Math.max(0, card.outstanding || 0);
  const ratio = Math.max(0, amount / card.creditLimit);
  return { amount, ratio, status: amount <= 0 ? 'breached' : ratio < 0.5 ? 'warning' : 'healthy' };
}

/** Whether a timeline event is this card's: spending on it, or a payment to or from it. */
export function isCardEvent(evt, cardId) {
  return [evt.cardAccountId, evt.cardPaymentFor, evt.cardSourceId, evt.cardDestinationId]
    .some((id) => id && String(id) === String(cardId));
}

/** Whether it is spending on this card, not a payment, a transfer or money in. */
export function isCardSpending(evt, cardId) {
  return Boolean(evt.isCardSpend) && String(evt.cardAccountId) === String(cardId) && !evt.cardPaymentFor && evt.itemType !== 'actual-income';
}

function UsedBar({ card }) {
  if (!(card.creditLimit > 0)) return null;
  const used = Math.min(1, Math.max(0, card.outstanding) / card.creditLimit);
  const percent = Math.round(used * 100);
  return (
    <span className={`pcard-bar ${used > 0.8 ? 'high' : used > 0.5 ? 'mid' : ''}`} role="img" aria-label={`${percent}% of the limit used`}>
      <span style={{ width: `${percent}%` }} />
    </span>
  );
}

/** Plan's "Cards": what each card owes and its bill. A row filters the page to that card. */
export function PlanCardsSection({ cards = [], currencySymbol = '₹', onSelect }) {
  if (cards.length === 0) return null;
  const money = (v) => formatCurrencyWhole(v || 0, currencySymbol);
  return (
    <section className="summary-card plan-insight-card" aria-labelledby="plan-cards-title" data-testid="plan-cards">
      <div className="pic-head">
        <h3 id="plan-cards-title" className="pic-title">Cards</h3>
        <span className="pic-total tabular-nums">{money(cards.reduce((sum, c) => sum + (c.outstanding || 0), 0))}</span>
      </div>
      <ul className="upcoming-list">
        {cards.map((card) => {
          const status = cardStatus(card, currencySymbol);
          return (
            <li key={card.id} className="pcard-item">
              <button type="button" className="pcard-row" onClick={() => onSelect(card.id)}>
                <CreditCardIcon size={16} />
                <span className="upcoming-main">
                  <span className="upcoming-name">{card.name}</span>
                  <span className={`upcoming-when ${status.tone ? `pcard-${status.tone}` : ''}`}>{status.text}</span>
                </span>
                <span className="pcard-figures tabular-nums">
                  <span className="upcoming-amount">{money(card.outstanding)}</span>
                  {card.creditLimit > 0 && <span className="upcoming-when">of {money(card.creditLimit)}</span>}
                </span>
                <UsedBar card={card} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The top of Plan while it is filtered to one card, in place of safe to spend. A tap opens its Details. */
export function PlanCardSummary({ card, currencySymbol = '₹', detailsOpen = false, onOpenDetails = null }) {
  const money = (v) => formatCurrencyWhole(v || 0, currencySymbol);
  const status = cardStatus(card, currencySymbol);
  // An earlier month has no open bill, so billed is what is owed and not unbilled
  const unbilled = card.unbilled ?? card.unbilledSoFar ?? 0;
  return (
    <section className="summary-card plan-insight-card pcard-summary" aria-label={card.name} data-testid="plan-card-summary">
      <div className="pic-head">
        <h3 className="pic-title">Owed</h3>
        <span className={`upcoming-when pcard-status ${status.tone ? `pcard-${status.tone}` : ''}`}>
          {status.text}
          {onOpenDetails && <ChevronRightIcon size={16} />}
        </span>
      </div>
      <div className="pic-head pcard-owed">
        <span className="mh-value">{money(card.outstanding)}</span>
        {card.creditLimit > 0 && <span className="upcoming-when tabular-nums">of {money(card.creditLimit)}</span>}
      </div>
      <UsedBar card={card} />
      <dl className="pcard-facts tabular-nums">
        <div><dt>Billed</dt><dd>{money(Math.max(0, (card.outstanding || 0) - unbilled))}</dd></div>
        <div><dt>Unbilled</dt><dd>{money(unbilled)}</dd></div>
        {card.creditLimit > 0 && <div><dt>Limit left</dt><dd>{money(Math.max(0, card.creditLimit - (card.outstanding || 0)))}</dd></div>}
      </dl>
      {/* Covers the card, so a tap anywhere on it counts */}
      {onOpenDetails && (
        <button type="button" className="pcard-hit" onClick={onOpenDetails} aria-haspopup="dialog" aria-expanded={detailsOpen} aria-label={`${card.name} details`} />
      )}
    </section>
  );
}
