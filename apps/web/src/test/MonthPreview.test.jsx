import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { api } from '../api.js';
import { GoalsScreen } from '../screens/GoalsScreen.jsx';
import { PlanScreen } from '../screens/PlanScreen.jsx';

// ADR 0099: a month that is over shows what happened, not what is safe to spend
const month = { year: 2026, month: 11, startDate: '2026-10-30', endDate: '2026-11-29', currencySymbol: '₹', safetyFloor: 0 };
const change = (previous, diff, pct) => ({ previous, diff, pct });
const november = {
  key: '2026-11', year: 2026, month: 11, start: '2026-10-30', end: '2026-11-29', lengthDays: 31, isRunning: false,
  income: 8000000, spent: 5000000, bills: 3000000, everyday: 2000000, invested: 1000000, moneyIn: 8200000, moneyOut: 6200000,
  perDay: 64500, noSpendDays: 9, endBalance: 9000000, biggestDay: { date: '2026-11-08', amount: 450000 },
  categories: [{ name: 'Rent', amount: 3000000, previous: 3000000, count: 1 }, { name: 'Food', amount: 2000000, previous: 1000000, count: 12 }],
  comparison: { key: '2026-10', start: '2026-09-30', end: '2026-10-29', spent: change(4000000, 1000000, 25) }
};
const bank = { _id: 'bank-1', name: 'Main', openingBalance: 0 };
const simulation = { todayBalance: 100, events: [], dailyBalances: [], cards: [] };
const plan = (props) => render(<PlanScreen month={month} items={[]} simulation={simulation} bankAccounts={[bank]} isPreview onOpenUnifiedEntry={() => {}} {...props} />);
const wealth = (props) => render(<GoalsScreen month={month} isPreview goals={[]} {...props} />);

describe('A preview month', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getBreakdown').mockResolvedValue({ months: [november], years: [], recent: null });
    vi.spyOn(api, 'getWealth').mockResolvedValue(null);
    vi.spyOn(api, 'getWealthMonth').mockResolvedValue({
      key: '2026-11',
      month: { key: '2026-11', year: 2026, month: 11, income: 8000000, needs: 3000000, wants: 2000000, saved: 3000000, needsShare: 38, wantsShare: 25, savedShare: 38, before: null },
      close: { on: '2026-11-29', netCash: 9000000, opening: 7000000, saved: 2000000, income: 8000000, spent: 5000000, invested: 1000000 }
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('on Plan, says what was spent and where it went in place of safe to spend and due soon', async () => {
    plan();
    const hero = await screen.findByTestId('plan-preview');
    expect(hero).toHaveTextContent('₹50,000');
    expect(hero).toHaveTextContent('spent in Nov');
    expect(hero).toHaveTextContent('25%');
    const split = within(hero).getByRole('img', { name: /Where the income went/ });
    expect(split).toHaveAccessibleName(/Bills ₹30,000 .*Everyday ₹20,000 .*Invested ₹10,000 .*Left over ₹20,000/);
    expect(screen.getByRole('region', { name: 'Categories' })).toHaveTextContent('Food');
    expect(screen.getByRole('region', { name: 'In short' })).toHaveTextContent('Biggest day₹4,500');
    expect(screen.queryByText(/safe to spend/)).toBeNull();
    expect(screen.queryByText('Due soon')).toBeNull();
    // Details has its own tests
    api.getBreakdown.mockReturnValue(new Promise(() => {}));
    fireEvent.click(within(hero).getByRole('button'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('on Plan, a month in force keeps safe to spend', () => {
    plan({ isPreview: false });
    expect(screen.getByText(/safe to spend today/)).toBeInTheDocument();
    expect(screen.queryByTestId('plan-preview')).toBeNull();
  });

  it('on Plan, one account has its own figures and no split of the income', async () => {
    plan({ selectedAccountId: 'bank-1' });
    const hero = await screen.findByTestId('plan-preview');
    expect(api.getBreakdown).toHaveBeenCalledWith('bank-1');
    expect(within(hero).queryByRole('img')).toBeNull();
    expect(screen.getByRole('region', { name: 'In short' })).toHaveTextContent('Money in₹82,000');
  });

  it('on Plan, offers a retry when it cannot load, and says when there is nothing', async () => {
    api.getBreakdown.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ months: [], years: [] });
    plan();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No entries')).toBeInTheDocument();
  });

  it('on Wealth, shows how the month ended and what changed, not today', async () => {
    wealth();
    const hero = await screen.findByTestId('wealth-preview');
    expect(hero).toHaveTextContent('Net cash on 29 Nov');
    expect(hero).toHaveTextContent('₹90,000');
    expect(hero).toHaveTextContent('Up ₹20,000 in Nov');
    const rows = screen.getByRole('region', { name: 'What changed' });
    expect([...rows.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Started with₹70,000', 'Income₹80,000', 'Spent−₹50,000', 'Invested−₹10,000', 'Ended with₹90,000'
    ]);
    expect(screen.getByRole('region', { name: 'Needs, wants and saved' })).toHaveTextContent('38%');
    expect(screen.queryByText('Net worth')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(api.getWealth).not.toHaveBeenCalled();
  });
});
