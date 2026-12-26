import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { PlanScreen } from '../screens/PlanScreen.jsx';
import { cardHeadroom, cardStatus, isCardEvent } from '../components/PlanCards.jsx';
import { billStatus } from '../components/CardPlan.jsx';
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
const monthOf = (key, over = {}) => ({
  key, year: 2026, month: Number(key.slice(5)), start: `${key}-01`, end: `${key}-28`, lengthDays: 28, isRunning: false,
  spent: 205000, everyday: 205000, bills: 0, moneyIn: 150000, moneyOut: 205000, transferIn: 150000, transferOut: 0, perDay: 7321,
  biggestDay: { date: `${key}-03`, amount: 200000 }, categories: [{ name: 'Shopping', amount: 205000, previous: null, count: 2 }],
  everydayByDay: [0, 0, 205000], billsByDay: [0, 0, 0], endBalance: -6000000, comparison: null, ...over
});
const bill = (id, over) => ({ id, cycleStart: '2026-08-16', cycleEnd: '2026-09-15', dueDate: '2026-10-05', amount: 4000000, paid: 0, remaining: 4000000, state: 'overdue', ...over });
const statements = [
  bill('s1'),
  bill('s2', { cycleStart: '2026-07-16', cycleEnd: '2026-08-15', amount: 1500000, paid: 1500000, remaining: 0, state: 'paid' }),
  bill('s3', { cycleStart: '2026-06-16', cycleEnd: '2026-07-15', amount: 0, remaining: 0, state: 'paid' })
];
const openEntry = vi.fn();
const open = (sim = simulation) => render(
  <PlanScreen month={month} items={[]} simulation={sim} bankAccounts={[{ _id: 'bank-1', name: 'Main', openingBalance: 5000000 }]} onOpenUnifiedEntry={openEntry} />
);

describe('Cards on Plan', () => {
  beforeEach(() => {
    openEntry.mockClear();
    vi.spyOn(api, 'getBreakdown').mockResolvedValue({ months: [monthOf('2026-09', { spent: 90000 }), monthOf('2026-10', { comparison: { key: '2026-09', start: '2026-09-01', end: '2026-09-28', spentByDay: [0, 90000], endBalance: { previous: -5000000, diff: -1000000, pct: null } } })], years: [], recent: { today: 0, last7: 0, last7Change: null } });
    vi.spyOn(api, 'getCard').mockImplementation(async (id) => (id === 'card-1' ? { ...hdfc, statements } : { ...axis, statements: [] }));
  });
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

  it('a card pill shows only that card, and Reset goes back', async () => {
    open();
    const pill = [...document.querySelectorAll('.account-filter-pill')].find((b) => b.textContent.includes('HDFC Millennia'));
    expect(pill).toHaveTextContent('−₹60,000');
    expect(pill.querySelector('.headroom-warning')).toHaveStyle({ width: '40%' });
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

  it('a row in Cards opens the same view', async () => {
    open();
    fireEvent.click(within(screen.getByTestId('plan-cards')).getByRole('button', { name: /Axis Ace/ }));
    expect(screen.getByText(/Showing only/)).toHaveTextContent('Axis Ace');
    expect(screen.queryByText('Limit left')).toBeNull();
    expect(screen.getByText('Snacks')).toBeInTheDocument();
    expect(await screen.findByText('No bills yet')).toBeInTheDocument();
  });

  it("lists the card's bills, and pays the one that is due", async () => {
    open();
    fireEvent.click(within(screen.getByTestId('plan-cards')).getByRole('button', { name: /HDFC/ }));
    const bills = within(screen.getByTestId('card-bills'));
    await bills.findByText('Paid');
    expect(bills.getAllByRole('listitem')).toHaveLength(2); // an empty bill says nothing
    expect(bills.getByText('₹15,000')).toBeInTheDocument();
    fireEvent.click(bills.getByRole('button', { name: 'Pay bill' }));
    const form = await screen.findByTestId('pay-bill-form');
    expect(within(form).getByRole('radio', { name: 'Full ₹40,000' })).toBeChecked();
    expect(form).toHaveTextContent('Balance after₹10,000');
    fireEvent.click(within(form).getByRole('radio', { name: 'Other Amount' }));
    fireEvent.change(within(form).getByLabelText('Other amount'), { target: { value: '15000' } });
    expect(form).toHaveTextContent('₹25,000 left');
    expect(form).toHaveTextContent('Balance after₹35,000');
    const pay = vi.spyOn(api, 'payCardStatement').mockResolvedValue({});
    fireEvent.click(within(form).getByRole('button', { name: 'Pay ₹15,000' }));
    await waitFor(() => expect(pay).toHaveBeenCalledWith('s1', expect.objectContaining({ amount: 1500000, fromAccountId: 'bank-1' })));
  });

  it('a swipe steps through the accounts and cards, and stops at the ends', () => {
    open();
    const page = document.querySelector('.dashboard-layout');
    const swipe = (dx, dy = 0, on = page) => {
      fireEvent.touchStart(on, { touches: [{ clientX: 200, clientY: 200 }] });
      fireEvent.touchMove(on, { touches: [{ clientX: 200 + dx, clientY: 200 + dy }] });
      fireEvent.touchEnd(on, { touches: [] });
    };
    const chosen = () => document.querySelector('.account-filter-pill.active').textContent;
    swipe(150); // nothing before All
    expect(chosen()).toContain('All');
    swipe(-150);
    expect(chosen()).toContain('Main');
    swipe(-20, 150); // a scroll
    expect(chosen()).toContain('Main');
    swipe(-150);
    swipe(-150);
    expect(chosen()).toContain('Axis Ace');
    swipe(-150);
    expect(chosen()).toContain('Axis Ace');
    swipe(150);
    expect(chosen()).toContain('HDFC Millennia');
  });

  it("opens the card's Details from what it owes", async () => {
    open();
    fireEvent.click(within(screen.getByTestId('plan-cards')).getByRole('button', { name: /HDFC/ }));
    fireEvent.click(screen.getByRole('button', { name: 'HDFC Millennia details' }));
    const details = within(await screen.findByTestId('breakdown'));
    expect(await details.findByText('Oct 2026')).toBeInTheDocument();
    expect(api.getBreakdown).toHaveBeenLastCalledWith('card-1');
    const owed = details.getByText('Owed').closest('.bd-stat');
    expect(owed).toHaveTextContent('₹60,000');
    expect(owed).toHaveTextContent('vs ₹50,000');
    expect(details.getAllByText('Paid in').length).toBeGreaterThan(0);
    expect(details.queryByText('Balance')).toBeNull();
    expect(details.queryByText('Cashflow')).toBeNull();
  });

  it('leaves a bank view as it was', () => {
    open();
    fireEvent.click([...document.querySelectorAll('.account-filter-pill')].find((b) => b.textContent.includes('Main')));
    expect(screen.queryByTestId('card-bills')).toBeNull();
    expect(api.getCard).not.toHaveBeenCalled();
  });

  it('counts a bill as billed in an earlier month, which has no open bill', () => {
    open({ ...simulation, cards: [{ ...hdfc, outstanding: 350000, unbilled: 150000, openBill: null }] });
    fireEvent.click(within(screen.getByTestId('plan-cards')).getByRole('button', { name: /HDFC/ }));
    expect(within(screen.getByTestId('plan-card-summary')).getByText('Billed').parentElement).toHaveTextContent('₹2,000');
  });

  it('says where a bill stands', () => {
    expect(billStatus(bill('x', { state: 'draft' }))).toMatchObject({ tone: 'warn' });
    expect(billStatus(bill('x', { state: 'paid', paidLate: true })).text).toBe('Paid late');
    expect(billStatus(bill('x', { state: 'carried' })).text).toBe('Moved to next bill');
  });

  it('a pill shows the limit left, as a bank pill shows what is above its minimum', () => {
    expect(cardHeadroom({ creditLimit: 10000, outstanding: 2000 })).toEqual({ amount: 8000, ratio: 0.8, status: 'healthy' });
    expect(cardHeadroom({ creditLimit: 10000, outstanding: 12000 })).toMatchObject({ ratio: 0, status: 'breached' });
    expect(cardHeadroom({ creditLimit: 0, outstanding: 2000 })).toBeNull();
  });

  it('counts bill payments and transfers as the card\'s events', () => {
    expect(isCardEvent({ cardPaymentFor: 'card-1' }, 'card-1')).toBe(true);
    expect(isCardEvent({ cardDestinationId: 'card-1' }, 'card-1')).toBe(true);
    expect(isCardEvent({ cardAccountId: null }, 'card-1')).toBe(false);
    expect(cardStatus({ openBill: { isDraft: true, dueDate: '2026-10-05' } })).toMatchObject({ tone: 'warn' });
  });
});
