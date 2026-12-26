import { describe, it, expect, beforeEach } from 'vitest';
import {
  rankCategories, tidyCategory, categoryKey, resolveCategory,
  rememberCategoryUse, localCategoryUses, favouriteChoice, rememberChoice, usesFromTransactions } from '../utils/categoryBook.js';

const DEFAULTS = ['Food', 'Travel', 'Utilities', 'Health', 'Other'];
const NOW = Date.parse('2026-12-11T12:00:00Z');
const daysAgo = (d) => NOW - d * 86400000;

describe('learned categories', () => {
  beforeEach(() => window.localStorage.clear());

  it('a new user sees the built-in order, without Other', () => {
    const r = rankCategories({ defaults: DEFAULTS, now: NOW });
    expect(r.top).toEqual(['Food', 'Travel', 'Utilities', 'Health']);
    expect(r.rest).toEqual([]);
  });

  it('most used comes first; names match whatever the case', () => {
    const uses = [
      { name: 'rent', at: daysAgo(1) }, { name: 'Rent ', at: daysAgo(2) }, { name: 'RENT', at: daysAgo(3) },
      { name: 'Travel', at: daysAgo(1) }, { name: 'travel', at: daysAgo(4) },
      { name: 'Pets', at: daysAgo(5) }
    ];
    const r = rankCategories({ uses, defaults: DEFAULTS, now: NOW });
    expect(r.top).toEqual(['Rent', 'Travel', 'Pets', 'Food']);
    expect(r.rest).toEqual(['Utilities', 'Health']);
  });

  it('old uses fade: three uses a year ago lose to one this week', () => {
    const uses = [
      { name: 'Gym', at: daysAgo(365) }, { name: 'Gym', at: daysAgo(366) }, { name: 'Gym', at: daysAgo(367) },
      { name: 'Books', at: daysAgo(2) }
    ];
    const r = rankCategories({ uses, defaults: [], now: NOW, top: 1 });
    expect(r.top).toEqual(['Books']);
  });

  it('tidies typed names and reuses an existing spelling', () => {
    expect(tidyCategory('  pet   care ')).toBe('Pet Care');
    expect(tidyCategory('EMI')).toBe('Emi');
    expect(tidyCategory('iPhone EMI')).toBe('iPhone EMI');
    expect(categoryKey(' Pet  Care')).toBe('pet care');
    expect(resolveCategory('pet care', ['Food', 'Pet Care'])).toBe('Pet Care');
  });

  it('remembers uses in this browser, never "Other"', () => {
    rememberCategoryUse('spend', 'gifts', NOW);
    rememberCategoryUse('spend', 'Other', NOW);
    expect(localCategoryUses('spend')).toEqual([{ name: 'Gifts', at: NOW }]);
  });

  it('tap-to-cycle controls start on the most used option', () => {
    expect(favouriteChoice('repeat', ['one-time', 'recurring'], 'one-time')).toBe('one-time');
    rememberChoice('repeat', 'recurring');
    rememberChoice('repeat', 'recurring');
    rememberChoice('repeat', 'one-time');
    expect(favouriteChoice('repeat', ['one-time', 'recurring'], 'one-time')).toBe('recurring');
    rememberChoice('rollover', false);
    expect(favouriteChoice('rollover', [true, false], true)).toBe(false);
  });
});

// ---- In the entry sheet ----
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { UnifiedEntryModal } from '../components/UnifiedEntryModal.jsx';
import { fillPlace } from './placeHelper.js';

vi.mock('../api.js', () => ({ api: { getPersonFunds: vi.fn(), recommendPurchaseDate: vi.fn() } }));

const bank = { id: 'b1', _id: 'b1', name: 'Main Bank', isPrimary: true, openingBalance: 5000000 };
const today = new Date().toISOString().slice(0, 10);
const spend = (category) => ({ _id: category + Math.random(), type: 'expense', category, amount: 1000, date: today });

function renderEntry(props = {}) {
  return render(
    <UnifiedEntryModal isOpen onClose={vi.fn()} onLogTransaction={vi.fn()} onSaveItem={vi.fn()}
      bankAccounts={[bank]} wallets={[]} month={{ year: 2026, month: 12 }} {...props} />
  );
}

describe('categories in the entry sheet', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows the most used first, starts on the top one, and keeps the rest under Other', () => {
    renderEntry({ transactions: [spend('rent'), spend('Rent'), spend('Pets'), spend('Travel'), spend('Travel'), spend('Travel')] });
    const strip = within(screen.getByRole('listbox', { name: 'Category' }));
    expect(strip.getAllByRole('option').map((o) => o.textContent)).toEqual(['Travel', 'Rent', 'Pets', 'Food', 'Other']);
    expect(strip.getByRole('option', { name: 'Travel' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(strip.getByRole('option', { name: 'Other' }));
    const hidden = within(screen.getByRole('listbox', { name: 'Your other categories' }));
    expect(hidden.getAllByRole('option').map((o) => o.textContent)).toEqual(['Shopping', 'Utilities', 'Entertainment', 'Health']);
  });

  it('Other asks for a name, saves it tidy and matched without case, and learns it', async () => {
    const onLogTransaction = vi.fn().mockResolvedValue({ id: 't1' });
    renderEntry({ onLogTransaction, transactions: [spend('Pet Care')] });
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '300' } });
    fillPlace();
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Category' })).getByRole('option', { name: 'Other' }));
    fireEvent.change(screen.getByLabelText('Category name'), { target: { value: 'gym  membership' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onLogTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'Gym Membership' })));
    expect(localCategoryUses('spend').map((u) => u.name)).toEqual(['Gym Membership']);
  });
});

describe('usesFromTransactions', () => {
  it('leaves income out of spending categories, even when the row has no type', () => {
    const rows = [
      { category: 'Food', date: '2026-12-01' },
      { category: 'Salary', date: '2026-12-01', isIncome: true },
    ];
    expect(usesFromTransactions(rows).map((u) => u.name)).toEqual(['Food']);
  });

  it('leaves out own transfers, however the row marks them', () => {
    const rows = [
      { category: 'Food', date: '2026-12-01' },
      { category: 'Transfer', date: '2026-12-01', origin: 'transfer' },
      { category: 'Transfer', date: '2026-12-01', transferId: 't1' },
      { category: 'Transfer', date: '2026-12-01', destinationAccountId: 'a2' },
    ];
    expect(usesFromTransactions(rows).map((u) => u.name)).toEqual(['Food']);
  });
});
