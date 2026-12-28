import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { GoalsScreen } from '../screens/GoalsScreen.jsx';
import { api } from '../api.js';

vi.mock('../api.js', () => ({ api: { getWealth: vi.fn(), addHolding: vi.fn(), updateHolding: vi.fn(), deleteHolding: vi.fn() } }));

const holding = (over) => ({ id: 'h', kind: 'investment', type: 'gold', name: 'Gold bond', value: 4200000, valuedOn: '2026-12-01', monthlyIncome: 0, rate: null, includesLogged: false, ...over });
const page = (over = {}) => ({
  sheet: { inAccounts: 5000000, savings: 1500000, minimumBalance: 1000000, goalSavings: 500000, everyday: 3500000, investments: 6200000, loggedInvestments: 2000000, assets: 0, lent: 300000, owned: 11500000, overdrawn: 100000, cardsOwed: 400000, loans: 3600000, held: 0, owed: 4100000, netWorth: 7400000, monthlyIncome: 0 },
  pattern: { months: 3, income: 6500000, isUneven: false, needs: 3900000, wants: 1300000, saved: 1300000, invested: 0, needsShare: 60, wantsShare: 20, savedShare: 20, largestWant: null },
  plan: {
    reserve: 1950000, reserveTarget: 11700000, reserveMonths: 3,
    steps: [
      { kind: 'trim', name: 'Shopping', spends: 1000000, now: 0, monthly: 200000 },
      { kind: 'reserve', have: 1950000, target: 11700000, monthsHeld: 0.5, monthsWanted: 3, now: 0, monthly: 600000 },
      { kind: 'loan', id: 'l', name: 'Laptop loan', rate: 15, owed: 3600000, now: 900000, monthly: 700000 }
    ]
  },
  accounts: [{ id: 'a', name: 'HDFC', type: 'bank', balance: 5000000 }, { id: 'b', name: 'Cash', type: 'wallet', balance: -100000 }],
  cards: [{ id: 'c', name: 'ICICI Card', owed: 400000 }],
  holdings: [holding(), holding({ id: 'l', kind: 'loan', type: 'personal', name: 'Laptop loan', value: 3600000, rate: 15 })],
  ...over
});
const show = (props = {}) => render(<GoalsScreen month={null} goals={[]} {...props} />);
const region = (name) => within(screen.getByRole('region', { name }));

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
    fireEvent.click(region('In accounts').getByRole('button', { name: /Bills and spending.*₹35,000/ }));
    expect([onOpenPlan, onOpenAccounts].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    expect(region('Investments').getByText('Logged in Transactions')).toBeInTheDocument();
    expect(region('Assets').getByText('Lent to people')).toBeInTheDocument();
    ['Laptop loan', 'ICICI Card', 'Overdrawn'].forEach((t) => expect(region('You owe').getByText(t)).toBeInTheDocument());
  });

  it('lists the next steps in order, with their amounts', async () => {
    show();
    const steps = within(await screen.findByRole('region', { name: 'Next steps' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(steps).toEqual([
      '1Trim Shopping₹10,000 a month now−₹2,000 a month',
      '2Emergency fund0.5 of 3 months · ₹19,500 of ₹1,17,000₹6,000 a month',
      '3Pay off Laptop loan15% · ₹36,000 left₹9,000 now₹7,000 a month'
    ]);
    expect(region('Usual month').getByText('60%')).toHaveClass('is-off');
    expect(region('Usual month').getAllByText('20%')[1]).not.toHaveClass('is-off');
  });

  it('says what dated goals need when the month cannot cover it', async () => {
    const goals = (needed) => page({ plan: { ...page().plan, steps: [{ kind: 'goals', count: 2, target: 3000000, now: 0, monthly: 200000, needed }] } });
    api.getWealth.mockResolvedValueOnce(goals(500000)).mockResolvedValueOnce(goals(200000));
    const { unmount } = show();
    expect(await screen.findByText(/2 to buy.*needs ₹5,000 a month/)).toBeInTheDocument();
    unmount();
    show();
    expect(await screen.findByText(/2 to buy/)).not.toHaveTextContent('needs');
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
    api.getWealth.mockResolvedValue(page({ pattern: null, plan: null }));
    show();
    expect(await screen.findByText('Ready after your first full month')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Usual month' })).not.toBeInTheDocument();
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

  it('counts logged investments inside a new one unless switched off', async () => {
    api.addHolding.mockRejectedValue(new Error('No connection'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Logged in Transactions/ }));
    fireEvent.change(await screen.findByLabelText('Worth now'), { target: { value: '25000' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Index fund' } });
    const saved = { kind: 'investment', name: 'Index fund', type: 'mutual_fund', value: 2500000, monthlyIncome: 0 };
    fireEvent.submit(screen.getByTestId('holding-form'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection');
    expect(api.addHolding).toHaveBeenLastCalledWith({ ...saved, includesLogged: true });
    fireEvent.click(screen.getByRole('switch', { name: 'Includes logged investments' }));
    fireEvent.submit(screen.getByTestId('holding-form'));
    await waitFor(() => expect(api.addHolding).toHaveBeenLastCalledWith(saved));
  });

  it('asks before deleting', async () => {
    api.deleteHolding.mockResolvedValue(page({ holdings: [] }));
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Gold bond/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(api.deleteHolding).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Gold bond')).not.toBeInTheDocument());
    ask.mockRestore();
  });

  it('keeps the goals and offers a retry when it cannot load; a past month has the goals alone', async () => {
    api.getWealth.mockRejectedValueOnce(new Error('offline'));
    const goals = [{ id: 'g', name: 'Trip', targetAmount: 100, status: 'deferred' }];
    const { unmount } = show({ goals });
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('You own')).toBeInTheDocument();
    expect(screen.getByText('Trip')).toBeInTheDocument();
    unmount();
    api.getWealth.mockClear();
    show({ goals, isReviewMode: true });
    expect(screen.getByRole('heading', { level: 1, name: 'Goals' })).toBeInTheDocument();
    expect(api.getWealth).not.toHaveBeenCalled();
  });
});
