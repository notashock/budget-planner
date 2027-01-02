import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { buildBreakdown, listEntries } from '@budget/engine';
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
    vi.spyOn(api, 'getBreakdownEntries').mockImplementation(async (year, month) => listEntries({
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
    // 43,000 more than at November's close, and 12,000 of everyday spending in the last 30 days (17,000 with 25 Nov)
    expect(stat('Saved')).toHaveTextContent('Saved▲56%₹43,000Projected₹31,100');
  });

  it('shows the spending so far by date, next to the same day of the month before', async () => {
    open();
    const chart = await screen.findByRole('region', { name: 'Spending so far' });
    expect(chart).toHaveTextContent('10 Dec₹12,000');
    expect(chart).toHaveTextContent('10 Nov₹10,000');
    expect([...chart.querySelectorAll('.bd-axis-label')].map((el) => el.textContent)).toEqual(['1 Dec', '9 Dec', '16 Dec', '24 Dec', '31 Dec']);
    expect(chart).not.toHaveTextContent('Day ');
    // November is a day shorter: both end together, at the whole of it
    const lines = chart.querySelector('.bd-lines');
    vi.spyOn(lines, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 300 });
    fireEvent.pointerDown(lines, { clientX: 300 });
    expect(chart).toHaveTextContent('31 Dec–30 Nov₹15,000');
  });

  it('promises nothing past today while the salary is awaited', async () => {
    api.getBreakdown.mockResolvedValue(breakdown({
      entries: ENTRIES.map((t, i) => ({ id: `e${i}`, monthId: t.date.slice(0, 7), status: 'successful', ...t })),
      periods: [{ id: '2026-12', year: 2026, month: 12, startDate: '2026-12-01', endDate: '2026-12-12', isWaiting: true }]
    }));
    const plan = { billsLeft: 30000, lowestBalance: 100000, lowestDate: '2026-12-12', safetyFloor: 0, endBalance: 900000, isCycle: true };
    const { rerender } = open({ plan: { ...plan, isWaiting: true } });
    expect(await screen.findByText('Until the next salary')).toBeInTheDocument();
    expect(stat('Saved')).not.toHaveTextContent('Projected');
    expect(screen.queryByText('Balance before salary')).not.toBeInTheDocument();
    expect(screen.queryByText('Lowest balance')).not.toBeInTheDocument();
    rerender(<BreakdownSheet isOpen onClose={vi.fn()} monthKey="2026-12" currencySymbol="₹" plan={{ ...plan, isWaiting: false }} />);
    expect(screen.getByText('Balance before salary')).toBeInTheDocument();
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

  it('keeps the allowance to the month open on Plan', async () => {
    open({ allowance: <p>allowance</p> });
    fireEvent.click(await screen.findByRole('tab', { name: 'Day' }));
    expect(screen.getByText('allowance')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Month before' }));
    expect(screen.queryByText('allowance')).not.toBeInTheDocument();
    expect(stat('Biggest day')).toHaveTextContent('₹10,000');
  });

  it("has the month review's bills, entry counts and suggestion under Month", async () => {
    api.getBreakdown.mockResolvedValue(breakdown({
      repeating: [
        { name: 'Rent', date: '2026-11-03', amount: 900000, isFixed: true },
        { name: 'Power', date: '2026-11-08', amount: 120000, isFixed: false },
        { name: 'Wifi', date: '2026-12-20', amount: 90000, isFixed: true }
      ]
    }));
    open();
    const bills = async () => within(await screen.findByRole('region', { name: 'Repeating bills' }));
    expect((await bills()).getByText('20 Dec · Fixed')).toBeInTheDocument();
    // Dec is not over, so it suggests nothing yet
    expect(screen.queryByText('Suggested for next month')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Month before' }));
    expect((await bills()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Rent3 Nov · Fixed₹9,000', 'Power8 Nov · Variable₹1,200']);
    expect(within(screen.getByRole('region', { name: 'Categories' })).getByText('2 entries · 100%')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Suggested for next month' })).toHaveTextContent('₹16,500');
    expect(screen.queryByRole('button', { name: "Assistant's insight" })).not.toBeInTheDocument();
  });

  it("lists a category's entries on a tap, for a month and for a year", async () => {
    open();
    const card = async () => within(await screen.findByRole('region', { name: 'Categories' }));
    const row = async () => (await card()).getByRole('button', { name: /^Food/ });
    expect(api.getBreakdownEntries).not.toHaveBeenCalled();
    fireEvent.click(await row());
    expect(await (await card()).findByText('Sat, 5 Dec')).toBeInTheDocument();
    expect((await card()).queryByText('Pay')).not.toBeInTheDocument();
    fireEvent.click(await row());
    expect(await row()).toHaveAttribute('aria-expanded', 'false');
    expect((await card()).queryByText('Groceries')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Year' }));
    api.getBreakdownEntries.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(await row());
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect((await (await card()).findAllByText('Groceries'))).toHaveLength(4);
    expect(api.getBreakdownEntries).toHaveBeenLastCalledWith(2026, null, null);
  });

  it('shows next to each share how much of it changed, not how the amount did', async () => {
    api.getBreakdown.mockResolvedValue(breakdown({ entries: [
      spend('2026-11-01', 6000), spend('2026-11-02', 4000, { category: 'Rent' }),
      spend('2026-12-01', 6000), spend('2026-12-02', 14000, { category: 'Rent' })
    ] }));
    open();
    // The same amount on food, but 30% of spending where it was 60%
    expect(await screen.findByRole('button', { name: /^Food/ })).toHaveTextContent('Food1 entry · 30%▼30%₹6,000');
    expect(screen.getByRole('button', { name: /^Rent/ })).toHaveTextContent('Rent1 entry · 70%▲30%₹14,000');
    expect(screen.getByLabelText('30% less than its share in Nov')).toHaveClass('is-good');
  });

  it('gathers the small categories, and shows a long list ten at a time', async () => {
    const many = [
      ...Array.from({ length: 12 }, (_, i) => spend('2026-12-02', 1000, { id: `f${i}`, name: `Food ${i}` })),
      ...Array.from({ length: 9 }, (_, i) => spend('2026-12-03', 100 - i, { id: `c${i}`, name: `Item ${i}`, category: `Cat ${i}` }))
    ];
    api.getBreakdown.mockResolvedValue(breakdown({ entries: many }));
    api.getBreakdownEntries.mockImplementation(async (year, month) => listEntries({ entries: many, today: '2026-12-10', year, month }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: /^Food/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show all 12' }));
    expect(screen.getAllByText(/^Food \d+$/)).toHaveLength(12);
    fireEvent.click(screen.getByRole('button', { name: /^Everything else/ }));
    expect(screen.getAllByText(/^Item \d$/).map((n) => n.firstChild.textContent)).toEqual(['Item 8', 'Item 7', 'Item 6']);
    expect(screen.getByText('Thu, 3 Dec · Cat 8')).toBeInTheDocument();
  });

  it('asks the assistant about a month only on a tap', async () => {
    const ask = vi.spyOn(api, 'getMonthEndReview').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ aiExplanation: 'Food led your spending.' });
    open({ canExplain: true });
    const button = await screen.findByRole('button', { name: "Assistant's insight" });
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Food led your spending.')).toBeInTheDocument();
    expect(ask).toHaveBeenLastCalledWith(2026, 12, null);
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
    expect(screen.getByRole('region', { name: 'Cashflow' })).toHaveTextContent('In minus out₹43,000');
    expect(screen.queryByText('Net cash')).not.toBeInTheDocument();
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
