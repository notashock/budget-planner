import React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { UnifiedEntryModal } from '../components/UnifiedEntryModal.jsx';
import { claimEntryDraft, clearEntryDraft, holdEntryDraft } from '../utils/entryDraft.js';

const bank = { id: 'b1', name: 'HDFC', isPrimary: true, balance: 100000 };
const sheet = (props = {}) => (
  <UnifiedEntryModal isOpen onClose={vi.fn()} onLogTransaction={vi.fn()} bankAccounts={[bank]} wallets={[]} {...props} />
);
const amount = () => document.querySelector('input[inputmode="decimal"]');

describe('what is typed in the entry sheet', () => {
  afterEach(() => clearEntryDraft());

  it('comes back after signing in again as the same user', async () => {
    const first = render(sheet());
    fireEvent.change(amount(), { target: { value: '245' } });
    holdEntryDraft('u1'); // the login ended
    first.unmount();
    expect(claimEntryDraft('u1')).toBe(true);
    // The accounts arrive a moment after the sheet is back
    const second = render(sheet({ bankAccounts: [] }));
    await act(async () => {});
    second.rerender(sheet());
    await act(async () => {});
    expect(amount().value).toBe('245');
  });

  it('is dropped when someone else signs in', async () => {
    const first = render(sheet());
    fireEvent.change(amount(), { target: { value: '245' } });
    holdEntryDraft('u1');
    first.unmount();
    expect(claimEntryDraft('u2')).toBe(false);
    render(sheet());
    await act(async () => {});
    expect(amount().value).toBe('');
  });
});
