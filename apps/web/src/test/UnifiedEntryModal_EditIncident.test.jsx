import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { UnifiedEntryModal } from '../components/UnifiedEntryModal.jsx';
import { resolveEntryModeFromItem } from '../App.jsx';
import { fillPlace } from './placeHelper.js';

describe('QA Incident: Editing Income Transaction opens Plan form instead of Income form', () => {
  const mockBankAccounts = [
    { _id: 'bank-1', id: 'bank-1', name: 'HDFC Salary', openingBalance: 5000000, isPrimary: true }
  ];
  const mockWallets = [
    { _id: 'wallet-1', id: 'wallet-1', name: 'Paytm Cash', openingBalance: 200000 }
  ];

  it('correctly resolves entry modes for various transaction and item types via resolveEntryModeFromItem', () => {
    expect(resolveEntryModeFromItem({ type: 'income' })).toBe('income');
    expect(resolveEntryModeFromItem({ direction: 'income' })).toBe('income');
    expect(resolveEntryModeFromItem({ isIncome: true })).toBe('income');
    expect(resolveEntryModeFromItem({ origin: 'transfer' })).toBe('transfer');
    expect(resolveEntryModeFromItem({ isTransfer: true })).toBe('transfer');
    expect(resolveEntryModeFromItem({ origin: 'spot', status: 'successful' })).toBe('log');
    expect(resolveEntryModeFromItem({ origin: 'planned', type: 'one-time' })).toBe('plan');
    expect(resolveEntryModeFromItem({ type: 'recurring' })).toBe('plan');
    expect(resolveEntryModeFromItem(null)).toBe('log');
  });

  it('FIXED: should open Income tab and pre-populate fields when initialItem is an income transaction', () => {
    const incomeTransaction = {
      _id: 'tx-inc-101',
      id: 'tx-inc-101',
      title: 'Consulting Retainer',
      name: 'Consulting Retainer',
      amount: 450000, // ₹4,500.00
      date: '2026-11-02',
      type: 'income',
      direction: 'income',
      category: 'Freelance',
      tag: 'Freelance',
      accountId: 'bank-1'
    };

    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onLogTransaction={vi.fn()}
        onSaveItem={vi.fn()}
        initialItem={incomeTransaction}
        initialMode="income"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    // The active tab must be Income (Log Income / Direct Inflow), NOT Plan.
    const activeTab = screen.getByRole('button', { name: /^Income$/i });
    expect(activeTab).toHaveAttribute('data-active', 'true');

    // It should render the Income submission button
    const submitBtn = screen.getByRole('button', { name: /^(Save|Add)$/ });
    expect(submitBtn).toBeInTheDocument();

    // The hero amount input should be pre-filled with 4500
    const amountInput = screen.getByPlaceholderText('0.00');
    expect(amountInput.value).toBe('4500');

    // The title input should be pre-filled with 'Consulting Retainer'
    const titleInput = screen.getByDisplayValue('Consulting Retainer');
    expect(titleInput).toBeInTheDocument();
  });

  it('FIXED: submits updated income payload with normalized title and name', async () => {
    const handleLogTransaction = vi.fn();
    const incomeTransaction = {
      _id: 'tx-inc-101',
      id: 'tx-inc-101',
      title: 'Consulting Retainer',
      name: 'Consulting Retainer',
      amount: 450000,
      date: '2026-11-02',
      type: 'income',
      direction: 'income',
      category: 'Freelance',
      accountId: 'bank-1'
    };

    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onLogTransaction={handleLogTransaction}
        onSaveItem={vi.fn()}
        initialItem={incomeTransaction}
        initialMode="income"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    const submitBtn = screen.getByRole('button', { name: /^(Save|Add)$/ });
    fillPlace();
    fireEvent.click(submitBtn);

    expect(handleLogTransaction).toHaveBeenCalledWith(expect.objectContaining({
      isIncome: true,
      amount: 450000,
      date: '2026-11-02',
      title: 'Consulting Retainer',
      name: 'Consulting Retainer',
      accountId: 'bank-1'
    }));
  });
});

describe('UnifiedEntryModal - Plan Mode Recurring switch & Variable Info Popover', () => {
  const mockBankAccounts = [
    { _id: 'bank-1', id: 'bank-1', name: 'HDFC Salary', openingBalance: 5000000, isPrimary: true }
  ];
  const mockWallets = [
    { _id: 'wallet-1', id: 'wallet-1', name: 'Paytm Cash', openingBalance: 200000 }
  ];

  it('renders Plan mode, switches to Recurring without throwing, and shows day stepper dock', () => {
    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onLogTransaction={vi.fn()}
        onSaveItem={vi.fn()}
        initialMode="plan"
        month="2026-11"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    // Click "Recurring" switch
    const recurringBtn = screen.getByRole('button', { name: 'Repeat: One-Time' });
    fireEvent.click(recurringBtn);

    // Verify day-of-month stepper dock is visible and contains day input
    // The modal renders in a portal on <body>, not inside the render container
    const dayDock = document.body.querySelector('.modal-day-stepper-dock');
    expect(dayDock).toBeTruthy();
    expect(dayDock.textContent).toContain('Day');
    const dayInput = dayDock.querySelector('input[type="number"]');
    expect(dayInput).toBeTruthy();
  });

  it('offers Fixed vs Variable for monthly plans only', () => {
    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onLogTransaction={vi.fn()}
        onSaveItem={vi.fn()}
        initialMode="plan"
        month="2026-11"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    expect(screen.queryByText('Rollover')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Repeat: One-Time' }));

    const rollover = screen.getByRole('button', { name: 'Rollover: Fixed' });
    expect(screen.getByText(/Carries into next month/i)).toBeTruthy();

    fireEvent.click(rollover);
    expect(screen.getByRole('button', { name: 'Rollover: Variable' })).toBeTruthy();
    expect(screen.getByText(/drops automatically on rollover/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Repeat: Recurring' }));
    expect(screen.queryByText('Rollover')).toBeNull();
  });

  it('opens a saved monthly plan as monthly, and a saved one-time plan without Rollover', () => {
    const plan = { id: 'p1', name: 'Rent', status: 'planned', origin: 'planned', amount: 1800000, date: '2026-11-28', accountId: 'bank-1' };
    const sheet = (item) => (
      <UnifiedEntryModal isOpen onClose={vi.fn()} onLogTransaction={vi.fn()} onSaveItem={vi.fn()} initialMode="plan"
        initialItem={item} month="2026-11" bankAccounts={mockBankAccounts} wallets={mockWallets} />
    );
    const { unmount } = render(sheet({ ...plan, recurrence: 'monthly', recurrenceDay: 28, isFixed: false }));
    expect(screen.getByRole('button', { name: 'Repeat: Recurring' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rollover: Variable' })).toBeTruthy();
    expect(document.body.querySelector('.modal-day-stepper-dock input').value).toBe('28');
    unmount();
    render(sheet({ ...plan, recurrence: null, isFixed: false }));
    expect(screen.queryByText('Rollover')).toBeNull();
  });

  it('editing a plan has no paid toggle, and saving does not touch whether it is paid', async () => {
    const onSaveItem = vi.fn().mockResolvedValue({});
    render(
      <UnifiedEntryModal isOpen onClose={vi.fn()} onLogTransaction={vi.fn()} onSaveItem={onSaveItem} initialMode="plan"
        initialItem={{ id: 'p1', name: 'Rent', status: 'planned', origin: 'planned', amount: 1800000, date: '2026-11-28', accountId: mockBankAccounts[0]._id || mockBankAccounts[0].id }}
        month="2026-11" bankAccounts={mockBankAccounts} wallets={mockWallets} />
    );
    expect(screen.queryByText(/Payment (pending|done)/)).toBeNull();
    fireEvent.submit(document.body.querySelector('form'));
    await vi.waitFor(() => expect(onSaveItem).toHaveBeenCalled());
    expect(onSaveItem.mock.calls[0][0]).not.toHaveProperty('isPaid');
  });
});
