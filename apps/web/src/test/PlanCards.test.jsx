import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { PlanScreen } from '../screens/PlanScreen.jsx';
import { cardStatus, isCardEvent } from '../components/PlanCards.jsx';
import { api } from '../api.js';

const month = { year: 2026, month: 10, currencySymbol: '₹', safetyFloor: 0 };
const hdfc = {
  id: 'card-1', name: 'HDFC Millennia', creditLimit: 10000000, outstanding: 6000000, unbilled: 2000000,
  openBill: { statementId: 's1', remaining: 4000000, dueDate: '2026-10-05', isOverdue: true }
};
const axis = { id: 'card-2', name: 'Axis Ace', creditLimit: 0, outstanding: 50000, unbilled: 50000, nextStatementDate: '2026-10-28', openBill: null };
const base = { isActual: true, day: 3, date: '2026-10-03', itemType: 'actual-transaction' };
const simulation = {
  todayBalance: 5000000,
  events: [
    { ...base, transactionId: 't1', label: 'Headphones', amount: -200000, isCardSpend: true, cardAccountId: 'card-1' },
    { ...base, transactionId: 't2', label: 'Snacks', amount: -5000, isCardSpend: true, cardAccountId: 'card-2' },
    { ...base, transactionId: 't3', label: 'Rent', amount: -900000, bankAccountId: 'bank-1' }
  ],
  dailyBalances: [],
  cards: [hdfc, axis]
};
const open = (sim = simulation) => render(
  <PlanScreen month={month} items={[]} simulation={sim} bankAccounts={[{ _id: 'bank-1', name: 'Main', openingBalance: 5000000 }]} onOpenUnifiedEntry={vi.fn()} />
);

describe('Cards on Plan', () => {
  beforeEach(() => { vi.spyOn(api, 'getBreakdown').mockResolvedValue({ months: [], years: [], recent: { today: 0, last7: 0, last7Change: null } }); });
  afterEach(() => vi.restoreAllMocks());

  it('lists each card with what it owes, its limit and its bill', () => {
    open();
    const section = within(screen.getByTestId('plan-cards'));
    expect(section.getByText('₹60,500')).toBeInTheDocument();
    expect(section.getByText('₹60,000')).toBeInTheDocument();
    expect(section.getByText('of ₹1,00,000')).toBeInTheDocument();
    expect(section.getByText(/Overdue since/)).toHaveClass('pcard-bad');
    expect(section.getByText(/Next bill/)).toBeInTheDocument();
    expect(section.getAllByRole('img')).toHaveLength(1); // no bar without a limit
  });

  it('has no Cards section or card pills without cards', () => {
    open({ ...simulation, cards: [] });
    expect(screen.queryByTestId('plan-cards')).toBeNull();
    expect(document.querySelectorAll('.account-filter-pill')).toHaveLength(2);
  });

  it('a card pill shows only that card, and Reset goes back', () => {
    open();
    const pill = [...document.querySelectorAll('.account-filter-pill')].find((b) => b.textContent.includes('HDFC Millennia'));
    expect(pill).toHaveTextContent('−₹60,000');
    fireEvent.click(pill);

    const summary = within(screen.getByTestId('plan-card-summary'));
    expect(summary.getByText('Billed').parentElement).toHaveTextContent('₹40,000');
    expect(summary.getByText('Unbilled').parentElement).toHaveTextContent('₹20,000');
    expect(summary.getByText('Limit left').parentElement).toHaveTextContent('₹40,000');
    expect(document.querySelector('.mh-hit')).toBeNull();
    expect(screen.queryByTestId('plan-cards')).toBeNull();
    expect(screen.getByText('Headphones')).toBeInTheDocument();
    expect(screen.queryByText('Snacks')).toBeNull();
    expect(screen.queryByText('Rent')).toBeNull();

    fireEvent.click(screen.getByText('Reset'));
    expect(document.querySelector('.mh-hit')).not.toBeNull();
    expect(screen.getByText('Rent')).toBeInTheDocument();
  });

  it('a row in Cards opens the same view', () => {
    open();
    fireEvent.click(within(screen.getByTestId('plan-cards')).getByRole('button', { name: /Axis Ace/ }));
    expect(screen.getByText(/Showing only/)).toHaveTextContent('Axis Ace');
    expect(screen.getByText('Snacks')).toBeInTheDocument();
    expect(screen.queryByText('Limit left')).toBeNull();
  });

  it('counts bill payments and transfers as the card\'s events', () => {
    expect(isCardEvent({ cardPaymentFor: 'card-1' }, 'card-1')).toBe(true);
    expect(isCardEvent({ cardDestinationId: 'card-1' }, 'card-1')).toBe(true);
    expect(isCardEvent({ cardAccountId: null }, 'card-1')).toBe(false);
    expect(cardStatus({ openBill: { isDraft: true, dueDate: '2026-10-05' } })).toMatchObject({ tone: 'warn' });
  });
});
