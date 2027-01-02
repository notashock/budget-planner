import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { GoalsScreen } from '../screens/GoalsScreen.jsx';
import { api } from '../api.js';

vi.mock('../api.js', () => ({ api: { getWealth: vi.fn(), getWealthMonth: vi.fn(() => new Promise(() => {})), addHolding: vi.fn(), updateHolding: vi.fn(), deleteHolding: vi.fn(), getBreakdownEntries: vi.fn() } }));

const holding = (over) => ({ id: 'h', kind: 'investment', type: 'gold', name: 'Gold bond', value: 4200000, valuedOn: '2026-12-01', monthlyIncome: 0, rate: null, includesLogged: false, putIn: null, inIt: null, gotBack: 0, paid: 0, gain: null, isClosed: false, moves: [], ...over });
const split = (key, over = {}) => ({ key, year: 2026, month: Number(key.slice(5)), start: `${key}-01`, end: `${key}-28`, isRunning: false, income: 6500000, needs: 3900000, wants: 1300000, saved: 1300000, invested: 0, needsShare: 60, wantsShare: 20, savedShare: 20, before: null, ...over });
const months = [
  split('2026-10'),
  split('2026-11', { needs: 3500000, before: { key: '2026-10', end: '2026-10-31', isSameDays: false, income: 6500000, needs: 3900000, wants: 1200000, saved: 1300000 } }),
  split('2026-12', { isRunning: true, before: { key: '2026-11', end: '2026-11-28', isSameDays: true, income: 6500000, needs: 3500000, wants: 1300000, saved: 1300000 } })
];
const entry = (id, part, category, amount) => ({ id, date: '2026-11-05', name: id, category, amount: part === 'income' ? amount : -amount, part, refunds: [] });
const page = (over = {}) => ({
  sheet: { inAccounts: 5000000, savings: 1500000, minimumBalance: 1000000, goalSavings: 500000, everyday: 3500000, investments: 6200000, loggedInvestments: 2000000, assets: 0, lent: 300000, owned: 11500000, overdrawn: 100000, cardsOwed: 400000, loans: 3600000, held: 500000, owed: 4600000, netWorth: 6900000, monthlyIncome: 0 },
  pattern: { months: 3, income: 6500000, isUneven: false, needs: 3900000, wants: 1300000, saved: 1300000, invested: 0, needsShare: 60, wantsShare: 20, savedShare: 20, largestWant: null },
  months, shownMonth: '2026-12',
  emergencyFund: { have: 1950000, target: 15600000, left: 13650000, months: 3, monthsHeld: 0.3, monthly: 650000, needed: 650000, lines: [{ label: 'Recent monthly income', amount: 6500000 }, { label: 'Months to keep', text: '3 months', note: 'Uneven income' }] },
  details: {
    logged: [{ label: 'Tax saver', amount: 1500000, on: '2020-09-04' }, { label: 'Index SIP', amount: 500000, on: '2020-08-04' }],
    savings: [{ label: 'Minimum balance', amount: 1000000 }, { label: 'Goa trip', amount: 500000, date: '2027-12-20' }],
    everyday: [{ label: 'Held for people', amount: 500000 }, { label: 'Free to spend', amount: 3000000 }],
    held: [{ label: 'Asha', amount: 500000, note: 'Trip money', date: '2027-01-10' }],
    lent: [{ label: 'Ravi', amount: 300000 }]
  },
  plan: {
    monthly: 1300000, reserve: 1950000, reserveTarget: 11700000, reserveMonths: 3,
    steps: [
      { kind: 'trim', name: 'Shopping', spends: 1000000, now: 0, monthly: 200000, title: 'Spend less on Shopping', why: 'Your largest want', lines: [] },
      { kind: 'cards', spends: 2000000, wants: 900000, now: 0, monthly: 300000, title: 'Spend less on cards', why: 'Cards take 31% of your income, you keep 10%', lines: [{ label: 'Saved after the cut', amount: 1000000 }] },
      { kind: 'reserve', have: 1950000, target: 11700000, monthsHeld: 0.5, monthsWanted: 3, now: 0, monthly: 600000, title: 'Build an emergency fund', why: 'Covers 0.5 months of needs, aim for 3', lines: [{ label: 'You have', amount: 1950000 }, { label: 'Done in', text: '17 months' }] },
      { kind: 'loan', id: 'l', name: 'Laptop loan', rate: 15, owed: 3600000, now: 900000, monthly: 700000, title: 'Pay off Laptop loan', why: '15% interest a year', lines: [{ label: 'Still owed', amount: 3600000 }] }
    ]
  },
  accounts: [{ id: 'a', name: 'HDFC', type: 'bank', balance: 5000000 }, { id: 'b', name: 'Cash', type: 'wallet', balance: -100000 }],
  cards: [{ id: 'c', name: 'ICICI Card', owed: 400000 }],
  holdings: [holding(), holding({ id: 'l', kind: 'loan', type: 'personal', name: 'Laptop loan', value: 3600000, rate: 15 })],
  ...over
});
const show = (props = {}) => render(<GoalsScreen month={null} goals={[]} {...props} />);
const region = (name) => within(screen.getByRole('region', { name }));

// Dates are written with a year only when it isn't this one
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T06:00:00Z') });
afterAll(() => vi.useRealTimers());

describe('Wealth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getWealth.mockResolvedValue(page());
  });

  it('shows what is owned and owed, each account on its own side', async () => {
    const onOpenPlan = vi.fn(), onOpenAccounts = vi.fn();
    show({ onOpenPlan, onOpenAccounts });
    expect(await screen.findByText('₹1,15,000')).toBeInTheDocument();
    expect(region('In accounts').getByText('₹10,000 minimum · ₹5,000 goals')).toBeInTheDocument();
    fireEvent.click(region('In accounts').getByRole('button', { name: /Savings.*₹15,000/ }));
    fireEvent.click(region('In accounts').getByRole('button', { name: /For bills and spending₹30,000 free to spend₹35,000/ }));
    expect([onOpenPlan, onOpenAccounts].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    expect(region('In accounts').getAllByRole('listitem').map((li) => li.textContent)).toEqual(expect.arrayContaining(['Goa tripby 20 Dec 2027₹5,000', 'Held for people₹5,000', 'Free to spend₹30,000']));
    fireEvent.click(region('In accounts').getByRole('button', { name: /See Plan/ }));
    fireEvent.click(region('In accounts').getByRole('button', { name: /See accounts/ }));
    expect([onOpenPlan, onOpenAccounts].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    expect(region('Investments').getByText('Logged in Transactions')).toBeInTheDocument();
    expect(region('Assets').getByText('Lent to people')).toBeInTheDocument();
    ['Laptop loan', 'ICICI Card', 'Overdrawn'].forEach((t) => expect(region('You owe').getByText(t)).toBeInTheDocument());
  });

  it('names who money is held for and lent to, with the details inside', async () => {
    show();
    const held = within(await screen.findByRole('region', { name: 'You owe' })).getByRole('button', { name: /Held for people.*Asha.*₹5,000/ });
    expect(screen.queryByText(/Trip money/)).not.toBeInTheDocument();
    fireEvent.click(held);
    expect(region('You owe').getByText('Trip money · by 10 Jan 2027')).toBeInTheDocument();
    expect(region('Assets').getByRole('button', { name: /Lent to people.*Ravi/ })).toBeInTheDocument();
  });

  it('shows one month, set against the same days of the one before', async () => {
    api.getWealth.mockResolvedValueOnce(page()).mockResolvedValueOnce(page({ shownMonth: '2026-11' }));
    const { unmount } = show();
    const notes = () => ['Needs', 'Wants', 'Saved'].map((n) => region('Needs, wants and saved').getByRole('button', { name: new RegExp(`^${n}`) }).querySelector('.wealth-part-note').firstChild.textContent);
    expect(await screen.findByText('Dec · ₹65,000 in')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(notes()[0]).toBe('₹35,000 by 28 Nov (+₹4,000)');
    unmount();
    show();
    expect(await screen.findByText('Nov · ₹65,000 in')).toBeInTheDocument();
    expect(notes()).toEqual(['₹39,000 in Oct (−₹4,000)', '₹12,000 in Oct (+₹1,000)', '₹13,000 in Oct (same)']);
  });

  it('always has the emergency fund, with how its total is worked out inside', async () => {
    api.getWealth
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(page({ emergencyFund: { ...page().emergencyFund, monthly: 0 } }))
      .mockResolvedValueOnce(page({ pattern: null, plan: null, months: [], emergencyFund: null }));
    const first = show();
    const fund = within(await screen.findByRole('region', { name: 'Emergency fund' }));
    expect(fund.getByText('₹1,56,000')).toBeInTheDocument();
    const row = fund.getByRole('button', { name: /₹19,500.*₹1,36,500 to go.*12%.*0.3 of 3 months.*Save ₹6,500 a month/ });
    fireEvent.click(row);
    expect(fund.getByText('Uneven income')).toBeInTheDocument();
    first.unmount();
    const second = show();
    expect(await screen.findByText('Needs ₹6,500 a month')).toHaveClass('is-off');
    second.unmount();
    show();
    expect(await screen.findByText('Ready once your income is logged')).toBeInTheDocument();
  });

  it('opens logged investments to their transactions, and to the entry sheet only from inside', async () => {
    const onOpenEntry = vi.fn();
    show({ onOpenEntry });
    fireEvent.click(await screen.findByRole('button', { name: /Logged in Transactions.*Tax saver, Index SIP.*₹20,000/ }));
    expect(onOpenEntry).not.toHaveBeenCalled();
    expect(region('Investments').getByText('4 Sep 2020').closest('li')).toHaveTextContent('Tax saver4 Sep 2020₹15,000');
    fireEvent.click(region('Investments').getByRole('button', { name: 'Update value' }));
    expect(onOpenEntry).toHaveBeenCalledWith('invest', { invest: { action: 'own', kind: 'investment' } });
  });

  it('opens needs, wants and saved to their entries by category', async () => {
    api.getBreakdownEntries.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([
      entry('Rent', 'need', 'Utilities', 3000000), entry('Rice', 'need', 'Food', 500000), entry('Shoes', 'want', 'Shopping', 1300000),
      entry('Salary', 'income', 'Salary', 6500000), entry('Fund', 'invested', 'Investment', 200000), entry('Moved', null, 'Transfer', 100)
    ]);
    show();
    const card = within(await screen.findByRole('region', { name: 'Needs, wants and saved' }));
    fireEvent.click(card.getByRole('button', { name: /^Needs/ }));
    fireEvent.click(await card.findByRole('button', { name: 'Retry' }));
    fireEvent.click(await card.findByRole('button', { name: /Utilities1 entry₹30,000/ }));
    expect(card.getByText('Rent')).toBeInTheDocument();
    expect(card.getByRole('button', { name: /Food/ })).toBeInTheDocument();
    expect(card.queryByRole('button', { name: /Shopping|Transfer/ })).not.toBeInTheDocument();
    fireEvent.click(card.getByRole('button', { name: /^Saved/ }));
    expect(await card.findByRole('button', { name: /Income: Salary/ })).toBeInTheDocument();
    expect(card.getByRole('button', { name: /Invested, part of saved.*₹2,000/ })).toBeInTheDocument();
    expect(api.getBreakdownEntries.mock.calls).toEqual([[2026, 12], [2026, 12]]);
  });

  it('lists the next steps in order, with their amounts', async () => {
    show();
    const next = within(await screen.findByRole('region', { name: 'Next steps' }));
    expect(next.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '1Spend less on ShoppingYour largest want₹2,000 less a month›',
      '2Spend less on cardsCards take 31% of your income, you keep 10%₹3,000 less a month›',
      '3Pay off Laptop loan15% interest a year₹9,000 now₹7,000 a month›'
    ]);
    expect(next.getByText('₹13,000 a month to use')).toBeInTheDocument();
    fireEvent.click(next.getByRole('button', { name: /less on cards/ }));
    expect(next.getByText('Saved after the cut').closest('li')).toHaveTextContent('₹10,000');
    const card = region('Needs, wants and saved');
    expect(card.getByText('60%')).toHaveClass('is-off');
    expect(card.getAllByText('20%')[1]).not.toHaveClass('is-off');
  });

  it('loads again when a goal or what Plan holds back changes', async () => {
    const goal = { id: 'g', name: 'Trip', targetAmount: 100, status: 'deferred', targetDate: null };
    const sim = { todayBalance: 5000000, safetyFloor: 1000000, safeVelocity: { goalReserve: 0 } };
    const at = (g, s) => <GoalsScreen month={null} goals={[g]} simulation={s} />;
    const { rerender } = render(at(goal, sim));
    await screen.findByText('₹1,15,000');
    rerender(at({ ...goal }, { ...sim }));
    expect(api.getWealth).toHaveBeenCalledTimes(1);
    rerender(at({ ...goal, targetDate: '2027-04-10' }, sim));
    await waitFor(() => expect(api.getWealth).toHaveBeenCalledTimes(2));
    rerender(at({ ...goal, targetDate: '2027-04-10' }, { ...sim, safetyFloor: 2000000 }));
    await waitFor(() => expect(api.getWealth).toHaveBeenCalledTimes(3));
  });

  it('waits for a full month before it suggests anything', async () => {
    api.getWealth.mockResolvedValue(page({ pattern: null, plan: null, months: [] }));
    show();
    expect(await screen.findByText('Ready after your first full month')).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: 'Next steps' })).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Needs, wants and saved' })).not.toBeInTheDocument();
  });

  it('adds a loan with its interest', async () => {
    api.addHolding.mockResolvedValue(page());
    show();
    await screen.findByText('₹1,15,000');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Loan' }));
    fireEvent.change(await screen.findByLabelText('Still owed'), { target: { value: '1200.50' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Bike loan ' } });
    fireEvent.change(screen.getByLabelText('Interest (% a year)'), { target: { value: '9.5' } });
    fireEvent.submit(screen.getByTestId('holding-form'));
    await waitFor(() => expect(api.addHolding).toHaveBeenCalledWith({ kind: 'loan', name: 'Bike loan', type: 'home', value: 120050, rate: 9.5 }));
  });

  it('shows what an investment cost, gave back and gained, with its entries', async () => {
    const onOpenEntry = vi.fn();
    const move = { id: 'm', ids: ['e1', 'e2'], action: 'sell', amount: 600000, gain: 100000, date: '2020-11-03', accountId: 'a', note: '', closes: false };
    api.getWealth.mockResolvedValue(page({
      holdings: [holding({ putIn: 4000000, gotBack: 600000, paid: 50000, gain: 850000, moves: [move] })],
      pastHoldings: [holding({ id: 'old', name: 'Old fund', value: 0, putIn: 1000000, gotBack: 900000, gain: -100000, isClosed: true })]
    }));
    show({ onOpenEntry });
    fireEvent.click(await screen.findByRole('button', { name: /Gold bondGold · \+₹8,500₹42,000/ }));
    expect(region('Investments').getAllByRole('listitem').map((li) => li.textContent)).toEqual(expect.arrayContaining(['Put in₹40,000', 'Taken out₹6,000', 'Paid you₹500', 'Gain₹8,500']));
    fireEvent.click(region('Investments').getByRole('button', { name: /Sold3 Nov 2020₹6,000/ }));
    expect(onOpenEntry).toHaveBeenLastCalledWith('invest', null, expect.objectContaining({ id: 'e1', holdingId: 'h', holdingRole: 'back', amount: 600000 }));
    fireEvent.click(region('Investments').getByRole('button', { name: 'Take out' }));
    expect(onOpenEntry).toHaveBeenLastCalledWith('invest', { invest: { action: 'sell', holdingId: 'h' } });
    fireEvent.click(region('Sold').getByRole('button', { name: /Old fundGold · −₹1,000₹9,000/ }));
    expect(region('Sold').getByText('Loss')).toBeInTheDocument();
    expect(region('Sold').queryByRole('button', { name: 'Take out' })).not.toBeInTheDocument();
  });

  it('asks before deleting', async () => {
    api.deleteHolding.mockResolvedValue(page({ holdings: [] }));
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Gold bond/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(api.deleteHolding).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Gold bond')).not.toBeInTheDocument());
    ask.mockRestore();
  });

  it('keeps the goals and offers a retry when it cannot load; a past month does not ask for today', async () => {
    api.getWealth.mockRejectedValueOnce(new Error('offline'));
    const goals = [{ id: 'g', name: 'Trip', targetAmount: 100, status: 'deferred' }];
    const { unmount } = show({ goals });
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('You own')).toBeInTheDocument();
    expect(screen.getByText('Trip')).toBeInTheDocument();
    unmount();
    api.getWealth.mockClear();
    show({ goals, isReviewMode: true, month: { year: 2026, month: 10 } });
    expect(screen.getByText('Trip')).toBeInTheDocument();
    expect(api.getWealth).not.toHaveBeenCalled();
  });
});
