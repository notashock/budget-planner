import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { UnifiedEntryModal } from '../components/UnifiedEntryModal.jsx';
import { api } from '../api.js';
import { forgetCategoryModel, refreshCategoryModel } from '../utils/categoryLearner.js';

vi.mock('../api.js', () => ({
  api: { getWealth: vi.fn(), addHolding: vi.fn(), addHoldingMove: vi.fn(), updateHoldingMove: vi.fn(), getCategoryEntries: vi.fn() }
}));

const fund = { id: 'h', kind: 'investment', type: 'mutual_fund', name: 'Index fund', value: 1200000, putIn: 1000000, inIt: 1000000, gotBack: 0, paid: 0, gain: 200000, isClosed: false, includesLogged: false, moves: [] };
const page = (over = {}) => ({ sheet: { loggedInvestments: 0 }, holdings: [fund], pastHoldings: [], ...over });
const banks = [{ id: 'b', name: 'HDFC', currentBalance: 5000000, isPrimary: true }];
const show = (props = {}) => {
  const onHoldingSaved = vi.fn(), onLogTransaction = vi.fn();
  render(<UnifiedEntryModal isOpen onClose={vi.fn()} bankAccounts={banks} wallets={[]} creditCards={[]} plannedItems={[]} currencySymbol="₹"
    initialMode="invest" onHoldingSaved={onHoldingSaved} onLogTransaction={onLogTransaction} {...props} />);
  return { onHoldingSaved, onLogTransaction };
};
const pick = (name) => fireEvent.click(screen.getByRole('radio', { name }));
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('investments and assets in the entry sheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    forgetCategoryModel();
    api.getWealth.mockResolvedValue(page());
    api.getCategoryEntries.mockResolvedValue({ entries: [], incomes: [] });
    ['addHolding', 'addHoldingMove', 'updateHoldingMove'].forEach((f) => api[f].mockResolvedValue(page()));
  });

  it('logs a first purchase as a new holding', async () => {
    api.getWealth.mockResolvedValue(page({ holdings: [] }));
    const { onHoldingSaved } = show();
    type(/^Amount/, '500');
    type('Name', 'Gold coin');
    pick('Jewellery');
    fireEvent.submit(screen.getByTestId('invest-form'));
    await waitFor(() => expect(onHoldingSaved).toHaveBeenCalled());
    expect(api.addHoldingMove).toHaveBeenCalledWith(expect.objectContaining({ action: 'buy', amount: 50000, accountId: 'b', holding: { kind: 'asset', type: 'jewellery', name: 'Gold coin' } }));
  });

  it('takes money out, telling the gain, all of it or a part', async () => {
    show({ initialPreset: { invest: { action: 'sell', holdingId: 'h' } } });
    await screen.findByRole('radio', { name: 'Index fund' });
    type(/^Amount/, '6000');
    expect(screen.getByTestId('invest-gain')).toHaveTextContent('Gain₹1,000');
    fireEvent.click(screen.getByRole('switch', { name: 'Sold all of it' }));
    expect(screen.getByTestId('invest-gain')).toHaveTextContent('Loss₹4,000');
    fireEvent.click(screen.getByRole('button', { name: 'All ₹12,000' }));
    expect(screen.getByTestId('invest-gain')).toHaveTextContent('Gain₹2,000');
    fireEvent.submit(screen.getByTestId('invest-form'));
    await waitFor(() => expect(api.addHoldingMove).toHaveBeenCalledWith(expect.objectContaining({ action: 'sell', amount: 1200000, holdingId: 'h', closes: true })));
  });

  it('adds what is already owned without an entry, and never counts logged money twice', async () => {
    api.getWealth.mockResolvedValue(page({ holdings: [], sheet: { loggedInvestments: 300000 } }));
    show({ initialPreset: { invest: { action: 'own', kind: 'investment' } } });
    const includes = await screen.findByRole('switch', { name: 'Includes logged investments' });
    expect(includes).toHaveAttribute('aria-checked', 'true');
    type(/^Worth now/, '4000');
    type('Name', 'Tax saver');
    fireEvent.submit(screen.getByTestId('invest-form'));
    await waitFor(() => expect(api.addHolding).toHaveBeenCalledWith({ kind: 'investment', type: 'mutual_fund', name: 'Tax saver', value: 400000, includesLogged: true }));
    expect(api.addHoldingMove).not.toHaveBeenCalled();
  });

  it('opens a sale whole, whichever of its entries was opened', async () => {
    const move = { id: 's1', ids: ['s1', 's2'], action: 'sell', amount: 600000, gain: 100000, date: '2026-12-03', accountId: 'b', note: 'Half', closes: false };
    api.getWealth.mockResolvedValue(page({ holdings: [{ ...fund, value: 600000, inIt: 500000, moves: [move] }] }));
    show({ initialItem: { id: 's2', holdingId: 'h', holdingRole: 'gain', isIncome: true, amount: 100000, date: '2026-12-03', accountId: 'b', name: 'Index fund gain' } });
    await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toHaveValue(6000));
    expect(within(screen.getByTestId('invest-action')).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Sold']);
    expect(screen.getByTestId('invest-gain')).toHaveTextContent('Gain₹1,000');
    type(/^Amount/, '7200');
    fireEvent.submit(screen.getByTestId('invest-form'));
    await waitFor(() => expect(api.updateHoldingMove).toHaveBeenCalledWith('s2', expect.objectContaining({ action: 'sell', amount: 720000, note: 'Half' })));
  });
});

describe('income sources', () => {
  const sources = () => within(screen.getByRole('listbox', { name: 'Source' })).getAllByRole('option').map((o) => o.textContent.trim());
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    forgetCategoryModel();
  });

  it('offers the ones in use and suggests what the model learned from past incomes', async () => {
    const at = new Date().toISOString();
    api.getCategoryEntries.mockResolvedValue({ entries: [], incomes: [
      ...['Anu maths class', 'Anu science class', 'Maths class Ravi'].map((name) => ({ name, category: 'Tuition', at })), { name: 'Phone sold', category: 'Sale', at }
    ] });
    await refreshCategoryModel();
    show({ initialMode: 'income' });
    expect(sources()).toEqual(['Tuition', 'Sale', 'Other']);
    fireEvent.change(screen.getByLabelText(/Description|Note|What/i, { selector: 'input' }), { target: { value: 'Science class June' } });
    expect(screen.getByRole('option', { name: 'Tuition' })).toHaveAttribute('aria-selected', 'true');
  });

  it('names a new source under Other, but never the salary', async () => {
    api.getCategoryEntries.mockResolvedValue({ entries: [], incomes: [] });
    const { onLogTransaction } = show({ initialMode: 'income' });
    expect(sources()).toEqual(['Freelance', 'Bonus', 'Gift', 'Other']);
    fireEvent.click(screen.getByRole('option', { name: 'Other' }));
    type('Source name', 'Salary');
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onLogTransaction).not.toHaveBeenCalled();
    type('Place', 'Home');
    type('Source name', 'Tuition');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onLogTransaction).toHaveBeenCalledWith(expect.objectContaining({ category: 'Tuition', isIncome: true })));
  });
});
