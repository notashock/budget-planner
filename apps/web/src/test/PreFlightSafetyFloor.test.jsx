import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { UnifiedEntryModal } from '../components/UnifiedEntryModal.jsx';
import { fillPlace } from './placeHelper.js';

describe('Pre-Flight Account Safety Floor Interception (Rule 4 & TC-ACC-05)', () => {
  const mockMonth = {
    year: 2026,
    month: 11,
    currencySymbol: '₹',
    incomeAmount: 5000000,
    safetyFloor: 1000000
  };

  const mockBankAccounts = [
    {
      id: 'bank-1',
      _id: 'bank-1',
      name: 'HDFC Salary Account',
      openingBalance: 5000000, // ₹50,000
      minimumBalance: 1000000, // ₹10,000 floor
      isPrimary: true
    }
  ];

  const mockWallets = [
    {
      id: 'wallet-1',
      _id: 'wallet-1',
      name: 'Cash Pocket',
      openingBalance: 200000, // ₹2,000
      minimumBalance: 0,
      isPrimary: false
    }
  ];

  it('intercepts spending that breaches account minimum balance with pre-flight warning and allows override', async () => {
    const handleLogTx = vi.fn().mockResolvedValue({});

    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onLogTransaction={handleLogTx}
        initialMode="log"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
        month={mockMonth}
        currencySymbol="₹"
      />
    );

    // Enter spending amount of ₹45,000 (leaves ₹5,000, breaching ₹10,000 floor)
    const amountInput = screen.getByPlaceholderText('0.00');
    fireEvent.change(amountInput, { target: { value: '45000' } });
    fillPlace();

    // The warning shows as you type, and Add turns into Add anyway
    expect(screen.getByTestId('consequence-line')).toHaveTextContent(/HDFC Salary Account ₹5,000.00 · ₹5,000.00 below your floor/);
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    expect(handleLogTx).not.toHaveBeenCalled();

    // A smaller amount clears the warning
    fireEvent.change(amountInput, { target: { value: '100' } });
    fillPlace();
    expect(screen.getByTestId('consequence-line')).not.toHaveTextContent(/below your floor/);
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();

    // Back above the floor, Add anyway saves in one tap
    fireEvent.change(amountInput, { target: { value: '45000' } });
    fillPlace();
    fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }));

    await waitFor(() => {
      expect(handleLogTx).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 4500000,
          bankAccountId: 'bank-1'
        })
      );
    });
  });

  it('intercepts inter-account transfer that breaches source account safety floor', async () => {
    const handleCreateTransfer = vi.fn().mockResolvedValue({});

    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onCreateTransfer={handleCreateTransfer}
        initialMode="transfer"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
        month={mockMonth}
        currencySymbol="₹"
      />
    );

    // Enter transfer amount of ₹45,000 from HDFC to Cash Pocket
    const amountInput = screen.getByPlaceholderText('0.00');
    fireEvent.change(amountInput, { target: { value: '45000' } });
    fillPlace();

    expect(screen.getByTestId('consequence-line')).toHaveTextContent(/below your floor/);
    expect(handleCreateTransfer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }));

    await waitFor(() => {
      expect(handleCreateTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 4500000,
          sourceBankAccountId: 'bank-1',
          destinationWalletId: 'wallet-1'
        })
      );
    });
  });

  it('does not raise false warning when account live balance is ~11k with lowest ~4k and logging 250 rs expense (even if DB currentBalance is 0)', async () => {
    const handleLogTx = vi.fn().mockResolvedValue({});

    // Account mimicking actual DB record: openingBalance is 4k, currentBalance is 0 (PostgreSQL default), minimumBalance is 1k
    const realBankAccounts = [
      {
        id: 'bank-1',
        _id: 'bank-1',
        name: 'HDFC Salary Account',
        openingBalance: 400000, // ₹4,000
        currentBalance: 0,      // PostgreSQL default value
        minimumBalance: 100000, // ₹1,000 floor
        isPrimary: true
      }
    ];

    // Authoritative live simulation result passed from App.jsx: live todayBalance is ~11k, lowest is ~4k
    const mockAccountSimulations = {
      'bank-1': {
        todayBalance: 1100000, // ₹11,000
        lowestBalance: 400000, // ₹4,000
        minimumBalance: 100000 // ₹1,000 floor
      }
    };

    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onLogTransaction={handleLogTx}
        initialMode="log"
        bankAccounts={realBankAccounts}
        wallets={mockWallets}
        month={mockMonth}
        accountSimulations={mockAccountSimulations}
        currencySymbol="₹"
      />
    );

    // Enter spending amount of ₹250 (11k - 250 = 10,750, safely above 1k floor)
    const amountInput = screen.getByPlaceholderText('0.00');
    fireEvent.change(amountInput, { target: { value: '250' } });
    fillPlace();

    // Submit form
    const submitBtn = screen.getByRole('button', { name: 'Add' });
    fireEvent.click(submitBtn);

    // Verify pre-flight warning modal DOES NOT appear
    expect(screen.getByTestId('consequence-line')).not.toHaveTextContent(/below your floor/);

    // Verify onLogTransaction is called directly
    await waitFor(() => {
      expect(handleLogTx).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 25000,
          bankAccountId: 'bank-1'
        })
      );
    });
  });

  it('correctly warns when a large expense legitimately drops live balance below safety floor', async () => {
    const handleLogTx = vi.fn().mockResolvedValue({});

    const realBankAccounts = [
      {
        id: 'bank-1',
        _id: 'bank-1',
        name: 'HDFC Salary Account',
        openingBalance: 400000,
        currentBalance: 0,
        minimumBalance: 100000, // ₹1,000 floor
        isPrimary: true
      }
    ];

    const mockAccountSimulations = {
      'bank-1': {
        todayBalance: 1100000, // ₹11,000
        lowestBalance: 400000,
        minimumBalance: 100000
      }
    };

    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onLogTransaction={handleLogTx}
        initialMode="log"
        bankAccounts={realBankAccounts}
        wallets={mockWallets}
        month={mockMonth}
        accountSimulations={mockAccountSimulations}
        currencySymbol="₹"
      />
    );

    // Enter spending of ₹10,500 (11k - 10.5k = ₹500, dropping below ₹1,000 floor)
    const amountInput = screen.getByPlaceholderText('0.00');
    fireEvent.change(amountInput, { target: { value: '10500' } });
    fillPlace();

    // Warning uses the live balance (₹11,000 − ₹10,500 = ₹500), not the stored one
    expect(screen.getByTestId('consequence-line')).toHaveTextContent(/₹500.00 · ₹500.00 below your floor/);
    expect(handleLogTx).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }));

    await waitFor(() => {
      expect(handleLogTx).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 1050000,
          bankAccountId: 'bank-1'
        })
      );
    });
  });

  it('does not raise false warning on transfer when source account live balance safely accommodates it', async () => {
    const handleCreateTransfer = vi.fn().mockResolvedValue({});

    const realBankAccounts = [
      {
        id: 'bank-1',
        _id: 'bank-1',
        name: 'HDFC Salary Account',
        openingBalance: 400000,
        currentBalance: 0,
        minimumBalance: 100000, // ₹1,000 floor
        isPrimary: true
      }
    ];

    const mockAccountSimulations = {
      'bank-1': {
        todayBalance: 1100000, // ₹11,000 live balance
        lowestBalance: 400000,
        minimumBalance: 100000
      }
    };

    render(
      <UnifiedEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onCreateTransfer={handleCreateTransfer}
        initialMode="transfer"
        bankAccounts={realBankAccounts}
        wallets={mockWallets}
        month={mockMonth}
        accountSimulations={mockAccountSimulations}
        currencySymbol="₹"
      />
    );

    // Enter transfer of ₹250 from HDFC to Cash Pocket
    const amountInput = screen.getByPlaceholderText('0.00');
    fireEvent.change(amountInput, { target: { value: '250' } });
    fillPlace();

    const transferSubmitBtn = screen.getByRole('button', { name: 'Add' });
    fireEvent.click(transferSubmitBtn);

    // Verify warning does NOT appear
    expect(screen.getByTestId('consequence-line')).not.toHaveTextContent(/below your floor/);

    await waitFor(() => {
      expect(handleCreateTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 25000,
          sourceBankAccountId: 'bank-1',
          destinationWalletId: 'wallet-1'
        })
      );
    });
  });
});
