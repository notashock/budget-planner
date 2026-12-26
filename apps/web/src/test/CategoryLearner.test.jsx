import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../api.js', () => ({ api: { getCategoryEntries: vi.fn() } }));
import { api } from '../api.js';
import { UnifiedEntryModal } from '../components/UnifiedEntryModal.jsx';
import { suggestCategory } from '../utils/categorySuggest.js';
import { rememberCategory } from '../utils/entryMemory.js';
import { forgetCategoryModel, learnedModel, learnedUses, refreshCategoryModel, teachCategory } from '../utils/categoryLearner.js';
import { clearUserScopedStorage } from '../utils/userScope.js';

const entries = [
  { name: 'Turf booking', category: 'Hangout', at: '2026-06-01' },
  { name: 'Turf with friends', category: 'Hangout', at: '2026-06-02' }
];

beforeEach(() => {
  forgetCategoryModel();
  api.getCategoryEntries.mockReset().mockResolvedValue({ entries: entries.map((e) => ({ ...e })) });
});

describe('the user\'s category model on the web', () => {
  it('suggests from the user\'s own entries once they load, and learns from a save at once', async () => {
    expect(suggestCategory('Turf booking')).toBeNull();
    await refreshCategoryModel();
    expect(suggestCategory('Turf on Sunday')).toBe('Hangout');
    teachCategory('Turf booking', 'Sports');
    expect(suggestCategory('turf  booking')).toBe('Sports');
    expect(learnedUses().map((u) => u.name)).toEqual(['Hangout', 'Hangout', 'Sports']);
  });

  it('trusts the server\'s list over an older answer kept in this browser', async () => {
    rememberCategory('Turf booking', 'Travel');
    expect(suggestCategory('Turf booking')).toBe('Travel');
    await refreshCategoryModel();
    expect(suggestCategory('Turf booking')).toBe('Hangout');
  });

  it('keeps working when the list cannot be loaded', async () => {
    api.getCategoryEntries.mockRejectedValue(new Error('offline'));
    await refreshCategoryModel();
    expect(learnedModel()).toBeNull();
    expect(suggestCategory('Uber to office')).toBe('Travel');
  });

  it('forgets everything on sign-out, even an answer still on its way', async () => {
    let answer;
    api.getCategoryEntries.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const loading = refreshCategoryModel();
    clearUserScopedStorage();
    answer({ entries });
    await loading;
    expect(learnedModel()).toBeNull();
  });

  it('picks a learned category in the entry sheet', async () => {
    render(
      <UnifiedEntryModal
        isOpen onClose={vi.fn()} onLogTransaction={vi.fn()} onSaveItem={vi.fn()} onCreateTransfer={vi.fn()}
        bankAccounts={[{ _id: 'b1', name: 'Main Bank', isPrimary: true, currentBalance: 100000 }]}
        wallets={[]} creditCards={[]} month={{ year: 2026, month: 11 }}
      />
    );
    await waitFor(() => expect(learnedModel()).not.toBeNull());
    fireEvent.change(screen.getByPlaceholderText(/Grocery/), { target: { value: 'Turf on Sunday' } });
    expect(screen.getByTestId('category-row')).toHaveTextContent(/Hangout/);
    expect(screen.getByText(/suggested/)).toBeInTheDocument();
  });
});
