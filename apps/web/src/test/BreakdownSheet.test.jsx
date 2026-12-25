import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { buildBreakdown, listMonthEntries } from '@budget/engine';
import { BreakdownSheet } from '../components/breakdown/BreakdownSheet.jsx';
import { shadeLevels } from '../components/breakdown/SpendingCalendar.jsx';
import { api } from '../api.js';

const spend = (date, rupees, over = {}) => ({ date, amount: rupees * 100, origin: 'spot', category: 'Food', isIncome: false, accountId: 'a', ...over });
const pay = (date, rupees) => spend(date, rupees, { isIncome: true, origin: 'salary', category: 'Salary' });
const ENTRIES = [
  pay('2026-10-01', 50000), spend('2026-10-05', 8000),
  pay('2026-11-01', 50000), spend('2026-11-05', 10000), spend('2026-11-25', 5000),
  pay('2026-12-01', 55000), spend('2026-12-05', 12000)
];
const breakdown = (over = {}) => buildBreakdown({ entries: ENTRIES, today: '2026-12-10', balanceNow: 12000000, ...over });

const open = (props = {}) => render(<BreakdownSheet isOpen onClose={vi.fn()} monthKey="2026-12" currencySymbol="₹" {...props} />);
const stat = (label) => screen.getByText(label, { selector: '.bd-stat-label' }).closest('.bd-stat');

describe('BreakdownSheet', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getBreakdown').mockResolvedValue(breakdown());
    vi.spyOn(api, 'getBreakdownEntries').mockImplementation(async (year, month) => listMonthEntries({
      entries: ENTRIES.map((t, i) => ({ id: `e${i}`, name: t.isIncome ? 'Pay' : 'Groceries', ...t })), today: '2026-12-10', year, month
    }));
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows each figure next to the same days of the month before', async () => {
    open();
    expect(await screen.findByText('vs 1 Nov – 10 Nov')).toBeInTheDocument();
    expect(within(stat('Spent')).getByText('₹12,000')).toBeInTheDocument();
    expect(within(stat('Spent')).getByLabelText('20% more than Nov')).toHaveClass('is-bad');
    expect(within(stat('Spent')).getByText('vs ₹10,000')).toBeInTheDocument();
    expect(within(stat('Income')).getByLabelText('10% more than Nov')).toHaveClass('is-good');
    expect(within(stat('Saved')).getByText('78% saved')).toBeInTheDocument();
  });

  it('steps to an earlier month and stops at the first one', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Month before' }));
    expect(screen.getByText('Nov 2026')).toBeInTheDocument();
    expect(within(stat('Spent')).getByText('₹15,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Month before' }));
    expect(screen.getByText('Oct 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Month before' })).toBeDisabled();
    // Nothing to compare the first month with
    expect(screen.queryByText(/^vs /)).not.toBeInTheDocument();
    expect(document.querySelector('.bd-delta')).toBeNull();
  });

  it('shows the year with a table of its months, and a month opens from its bars', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Year' }));
    const rows = within(screen.getByRole('table', { name: 'Each month of 2026' })).getAllByRole('row');
    expect(rows.map((r) => r.firstChild.textContent)).toEqual(['Month', 'Dec', 'Nov', 'Oct']);
    fireEvent.click(screen.getByRole('button', { name: /^Nov 2026: Income ₹50,000, spent ₹15,000/ }));
    expect(screen.getByRole('tab', { name: 'Month' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Nov 2026')).toBeInTheDocument();
  });

  it("keeps the allowance and the month review to the month open on Plan", async () => {
    const onOpenReview = vi.fn();
    open({ allowance: <p>allowance</p>, onOpenReview });
    await screen.findByText('vs 1 Nov – 10 Nov');
    fireEvent.click(screen.getByRole('button', { name: 'Month review' }));
    expect(onOpenReview).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Day' }));
    expect(screen.getByText('allowance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Month before' }));
    expect(screen.queryByText('allowance')).not.toBeInTheDocument();
    expect(stat('Biggest day')).toHaveTextContent('₹10,000');
    fireEvent.click(screen.getByRole('tab', { name: 'Month' }));
    expect(screen.queryByRole('button', { name: 'Month review' })).not.toBeInTheDocument();
  });

  it('shades each day by its spending and lists the entries of the day picked', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Day' }));
    const calendar = within(screen.getByRole('group', { name: 'Dec 2026' }));
    // Ten days so far; 1 December is a Tuesday
    expect(calendar.getAllByRole('button')).toHaveLength(10);
    expect(calendar.getByRole('button', { name: 'Tue, 1 Dec: ₹0' })).toHaveStyle({ gridColumnStart: '2' });
    const card = within(screen.getByRole('region', { name: 'Spending calendar' }));
    expect(calendar.getByRole('button', { name: 'Thu, 10 Dec: ₹0' })).toHaveAttribute('aria-current', 'date');
    expect(await card.findByText('No entries')).toBeInTheDocument();
    const fifth = calendar.getByRole('button', { name: 'Sat, 5 Dec: ₹12,000' });
    expect(fifth).toHaveClass('bd-level-4');
    fireEvent.click(fifth);
    expect(card.getByText('Groceries')).toBeInTheDocument();
    expect(card.getByText('₹12,000.00')).toBeInTheDocument();
    fireEvent.click(calendar.getByRole('button', { name: 'Tue, 1 Dec: ₹0' }));
    expect(card.getByText('+₹55,000.00')).toBeInTheDocument();
    fireEvent.keyDown(calendar.getByRole('button', { name: 'Tue, 1 Dec: ₹0' }), { key: 'ArrowDown' });
    expect(calendar.getByRole('button', { name: 'Tue, 8 Dec: ₹0' })).toHaveFocus();
    // A finished month opens on its dearest day
    fireEvent.click(screen.getByRole('button', { name: 'Month before' }));
    expect(screen.getByRole('button', { name: 'Thu, 5 Nov: ₹10,000' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the amount or count each Day figure is measured against', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Day' }));
    expect(stat('Everyday per day')).toHaveTextContent('vs ₹1,000');
    expect(stat('No-spend days')).toHaveTextContent('vs 9');
    // Nothing to measure today against
    expect(stat('Today')).not.toHaveTextContent('vs');
  });

  it("tries again when a day's entries could not load", async () => {
    api.getBreakdownEntries.mockRejectedValueOnce(new Error('offline'));
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Day' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load entries.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No entries')).toBeInTheDocument();
  });

  it('ranks days, so one big bill does not wash out the rest', () => {
    expect(shadeLevels([0, 100, 200, 300, 5000000, -50])).toEqual([0, 1, 2, 3, 4, 0]);
    expect(shadeLevels([0, 0])).toEqual([0, 0]);
  });

  it('shows money in, money out and the balance for one account', async () => {
    api.getBreakdown.mockResolvedValue(breakdown({ accountId: 'a' }));
    open({ accountId: 'a', accountName: 'HDFC' });
    expect(await screen.findByText('HDFC · vs 1 Nov – 10 Nov')).toBeInTheDocument();
    expect(api.getBreakdown).toHaveBeenCalledWith('a');
    expect(stat('Money in')).toHaveTextContent('₹55,000');
    expect(stat('Balance')).toHaveTextContent('₹1,20,000');
    expect(screen.queryByText('Net worth')).not.toBeInTheDocument();
  });

  it('says so when it could not load, and tries again', async () => {
    api.getBreakdown.mockRejectedValueOnce(new Error('offline'));
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your history.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Spent', { selector: '.bd-stat-label' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows an empty state before the first entry', async () => {
    api.getBreakdown.mockResolvedValue(breakdown({ entries: [] }));
    open();
    expect(await screen.findByText('No entries yet')).toBeInTheDocument();
  });
});
