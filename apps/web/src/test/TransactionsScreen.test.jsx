import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { BottomNav } from '../components/BottomNav.jsx';
import { TransactionsScreen, groupByDay, dayLabel } from '../screens/TransactionsScreen.jsx';

// What can be done to an entry is inside its opened card
const openCard = (title) => fireEvent.click(screen.getByRole('button', { name: title }));

describe('TransactionsScreen', () => {
  const mockBankAccounts = [
    { _id: 'bank-1', name: 'HDFC Salary', openingBalance: 5000000 }
  ];
  const mockWallets = [
    { _id: 'wallet-1', name: 'Paytm Cash', openingBalance: 200000 }
  ];

  const mockTransactions = [
    {
      _id: 'tx-1',
      name: 'Coffee & Snacks',
      amount: 45000,
      date: '2026-10-15',
      status: 'successful',
      origin: 'spot',
      category: 'Food',
      accountId: 'bank-1'
    },
    {
      _id: 'tx-2',
      name: 'Broadband Bill',
      amount: 150000,
      plannedAmount: 150000,
      plannedDate: '2026-10-21',
      status: 'planned',
      derivedStatus: 'due',
      origin: 'planned',
      category: 'Bills',
      accountId: 'bank-1'
    },
    {
      _id: 'tx-3',
      name: 'Cloud Storage',
      amount: 80000,
      plannedAmount: 80000,
      plannedDate: '2026-10-10',
      status: 'planned',
      derivedStatus: 'overdue',
      origin: 'planned',
      category: 'Tech',
      accountId: 'bank-1'
    },
    {
      _id: 'tx-4',
      name: 'Sony Headphones Goal',
      amount: 2500000,
      plannedAmount: 2500000,
      plannedDate: '2026-10-25',
      status: 'planned',
      derivedStatus: 'planned',
      origin: 'goal',
      goalId: 'goal-99',
      category: 'Gadgets',
      accountId: 'bank-1'
    }
  ];

  it('lists the last one logged first within a day, and says when inside the card', () => {
    const base = { ...mockTransactions[0], date: '2026-10-15' };
    render(
      <TransactionsScreen
        transactions={[
          { ...base, _id: 'a', name: 'Morning tea', location: 'Indiranagar', loggedAt: new Date(2026, 9, 15, 8, 34).toISOString() },
          { ...base, _id: 'b', name: 'Late entry', loggedAt: new Date(2026, 10, 23, 15, 5).toISOString() },
          { ...base, _id: 'c', name: 'No time' }
        ]}
        currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets}
      />
    );
    const captions = [...document.querySelectorAll('.tx-row')].map((r) => [
      r.querySelector('.tx-card-title').textContent, r.querySelector('.tx-row-caption').textContent
    ]);
    expect(captions).toEqual([
      ['Late entry', 'HDFC Salary'],
      ['Morning tea', 'HDFC Salary'],
      ['No time', 'HDFC Salary']
    ]);
    const tea = screen.getByRole('button', { name: 'Morning tea' });
    expect(tea.closest('.tx-row').textContent).not.toMatch(/8:34|Food|Indiranagar/);
    fireEvent.click(tea);
    for (const inside of [/8:34 AM/, 'Food', 'Indiranagar']) {
      expect(within(tea.closest('.tx-row')).getByText(inside)).toBeInTheDocument();
    }
  });

  it('renders filter & sort controls and displays successful transactions by default', () => {
    render(
      <TransactionsScreen
        transactions={mockTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
        onOpenUnifiedEntry={vi.fn()}
        onEditTransaction={vi.fn()}
        onPayTransaction={vi.fn()}
        onCancelTransaction={vi.fn()}
        onDeleteTransaction={vi.fn()}
      />
    );

    // Filter & Sort trigger exists
    expect(screen.getByTestId('tab-transactions')).toBeInTheDocument();

    // Default view shows successful transaction
    expect(screen.getByText('Coffee & Snacks')).toBeInTheDocument();
  });

  it('switches to planned commitments view and displays due & overdue badges', () => {
    render(
      <TransactionsScreen
        transactions={mockTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
        onOpenUnifiedEntry={vi.fn()}
        onEditTransaction={vi.fn()}
        onPayTransaction={vi.fn()}
        onCancelTransaction={vi.fn()}
        onDeleteTransaction={vi.fn()}
      />
    );

    // Click on Planned tab
    fireEvent.click(screen.getByTestId('tab-planned'));

    // Now planned transactions are visible
    expect(screen.getByText('Broadband Bill')).toBeInTheDocument();
    expect(screen.getByText('Cloud Storage')).toBeInTheDocument();
    expect(screen.getByText('Sony Headphones Goal')).toBeInTheDocument();

    // Badges exist
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('Due')).toBeInTheDocument();
  });

  it('pays a planned bill in one tap with its planned amount, today, from its account', () => {
    const quickPay = vi.fn();
    render(
      <TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} onQuickPay={quickPay} />
    );
    fireEvent.click(screen.getByTestId('tab-planned'));
    fireEvent.click(screen.getAllByRole('button', { name: /Mark Paid/i })[0]);
    expect(quickPay).toHaveBeenCalledWith('tx-3', { amount: 80000, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), accountId: 'bank-1' });
    expect(screen.queryByText('Confirm payment')).not.toBeInTheDocument();
  });

  it.each([['income', { isIncome: true }], ['a payment into another account', { destinationAccountId: 'card-1' }]])(
    'opens the details for %s, which one tap could not take back', (_kind, extra) => {
      const quickPay = vi.fn();
      const plan = { ...mockTransactions.find((t) => t._id === 'tx-3'), ...extra };
      render(
        <TransactionsScreen transactions={[plan]} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} onQuickPay={quickPay} />
      );
      fireEvent.click(screen.getByTestId('tab-planned'));
      fireEvent.click(screen.getByRole('button', { name: /Mark Paid/i }));
      expect(screen.getByText('Confirm payment')).toBeInTheDocument();
      expect(quickPay).not.toHaveBeenCalled();
    });

  it('cancels a planned payment from its row, without a question', () => {
    const handleCancel = vi.fn();
    render(
      <TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} onCancelTransaction={handleCancel} />
    );
    fireEvent.click(screen.getByTestId('tab-planned'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Sony Headphones Goal' }));
    expect(handleCancel).toHaveBeenCalledWith(expect.objectContaining({ _id: 'tx-4' }));
  });

  it('keeps cancelling the planned salary in the menu', () => {
    const salary = { id: 's1', name: 'Salary', status: 'planned', derivedStatus: 'planned', origin: 'salary', isIncome: true, amount: 100, plannedDate: '2026-11-30' };
    const handleCancel = vi.fn();
    render(<TransactionsScreen transactions={[salary]} currencySymbol="₹" onCancelTransaction={handleCancel} />);
    fireEvent.click(screen.getByTestId('tab-planned'));
    expect(screen.queryByRole('button', { name: 'Cancel Salary' })).not.toBeInTheDocument();
    openCard('Salary');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel payment' }));
    expect(handleCancel).toHaveBeenCalled();
  });

  it('switches view mode via Filter & Sort dropdown menu', () => {
    render(
      <TransactionsScreen
        transactions={mockTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    // Initial state: Coffee & Snacks (successful) is visible
    expect(screen.getByText('Coffee & Snacks')).toBeInTheDocument();

    // Open dropdown and switch
    fireEvent.click(screen.getByTestId('tab-planned'));

    // Switched to planned commitments
    expect(screen.getByText('Broadband Bill')).toBeInTheDocument();
  });

  it('opens the details from the row menu, filled with the planned values', async () => {
    const handlePay = vi.fn().mockResolvedValue({});

    render(
      <TransactionsScreen
        transactions={mockTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
        onPayTransaction={handlePay}
      />
    );

    // Switch to planned via tab
    fireEvent.click(screen.getByTestId('tab-planned'));

    const name = mockTransactions.find((t) => t._id === 'tx-3').name;
    openCard(name);
    fireEvent.click(screen.getByRole('button', { name: 'Mark as paid' }));

    // Modal opens pre-filled with 800 (80000 / 100)
    const confirmBtn = screen.getByRole('button', { name: /Confirm Paid/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(handlePay).toHaveBeenCalledWith(
        'tx-3',
        expect.objectContaining({
          amount: 80000,
          date: expect.any(String)
        })
      );
    });
  });
  it('switches between TRANSACTIONS and PLANNED via the top-level Section Tabs', () => {
    render(
      <TransactionsScreen
        transactions={mockTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    const txTab = screen.getByTestId('tab-transactions');
    const plannedTab = screen.getByTestId('tab-planned');

    expect(txTab).toHaveClass('active');
    expect(screen.getByText('Coffee & Snacks')).toBeInTheDocument();

    // Click PLANNED tab
    fireEvent.click(plannedTab);
    expect(plannedTab).toHaveClass('active');
    expect(screen.getByText('Broadband Bill')).toBeInTheDocument();

    // Click TRANSACTIONS tab
    fireEvent.click(txTab);
    expect(txTab).toHaveClass('active');
    expect(screen.getByText('Coffee & Snacks')).toBeInTheDocument();
  });

  it('renders transaction card with description, bank account underneath, centered date, + / - / neutral amount formatting, and edit & delete actions', () => {
    const handleEdit = vi.fn();
    const handleDelete = vi.fn();

    const diverseTransactions = [
      {
        _id: 'tx-debit',
        name: 'Groceries Store',
        amount: 250000,
        date: '2026-10-18',
        status: 'successful',
        origin: 'spot',
        category: 'Food',
        accountId: 'bank-1'
      },
      {
        _id: 'tx-credit',
        name: 'Client Bonus',
        amount: 1500000,
        isIncome: true,
        date: '2026-10-19',
        status: 'successful',
        origin: 'spot',
        category: 'Income',
        accountId: 'bank-1'
      },
      {
        _id: 'tx-transfer',
        name: 'ATM Cash Withdrawal',
        amount: 500000,
        date: '2026-10-20',
        status: 'successful',
        origin: 'transfer',
        accountId: 'bank-1',
        destinationAccountId: 'wallet-1'
      }
    ];

    render(
      <TransactionsScreen
        transactions={diverseTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
        onEditTransaction={handleEdit}
        onDeleteTransaction={handleDelete}
      />
    );

    // 1. Descriptions
    expect(screen.getByText('Groceries Store')).toBeInTheDocument();
    expect(screen.getByText('Client Bonus')).toBeInTheDocument();
    expect(screen.getByText('ATM Cash Withdrawal')).toBeInTheDocument();

    // 2. Bank account explicitly mentioned under description
    const bankMentions = screen.getAllByText('HDFC Salary');
    expect(bankMentions.length).toBeGreaterThanOrEqual(2);

    // Transfer mentions Source -> Destination
    expect(screen.getAllByText(/HDFC Salary → Paytm Cash/).length).toBeGreaterThanOrEqual(1);

    // 3. Amount conventions:
    // Debit: −₹2,500.00
    expect(screen.getByText('−₹2,500.00')).toBeInTheDocument();
    // Credit: +₹15,000.00
    expect(screen.getByText('+₹15,000.00')).toBeInTheDocument();
    // Neutral Transfer: ₹5,000.00 (without + or -)
    expect(screen.getByText('₹5,000.00')).toBeInTheDocument();

    // 4. Edit and Delete sit in the opened card
    openCard('ATM Cash Withdrawal');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(handleEdit).toHaveBeenCalledWith(diverseTransactions[2]);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(handleDelete).toHaveBeenCalledWith('tx-transfer');
  });

  it('renders planned transaction cards with description, bank account underneath, planned date, amount, Settle and Cancel actions', () => {
    const handlePay = vi.fn();
    const handleCancel = vi.fn();

    render(
      <TransactionsScreen
        transactions={mockTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
        onPayTransaction={handlePay}
        onCancelTransaction={handleCancel}
      />
    );

    // Switch to PLANNED tab
    fireEvent.click(screen.getByTestId('tab-planned'));

    // Description
    expect(screen.getByText('Broadband Bill')).toBeInTheDocument();

    // Bank account mentioned under description
    expect(screen.getAllByText('HDFC Salary').length).toBeGreaterThanOrEqual(1);

    // Actions present on planned card: Mark Paid and Cancel, and the rest once it is open
    expect(screen.getAllByRole('button', { name: /Mark Paid/i }).length).toBeGreaterThanOrEqual(1);
    openCard('Broadband Bill');
    expect(screen.getByRole('button', { name: 'Cancel Broadband Bill' })).toBeInTheDocument();
    expect([...document.querySelectorAll('.tx-details-action')].map((b) => b.getAttribute('aria-label')))
      .toEqual(['Edit', 'Mark as paid', 'Cancel payment']);
  });

  it('has no menu on a row: moving an entry sits between Edit and Delete in its card', () => {
    render(<TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} />);
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    openCard(mockTransactions.find((t) => t.status === 'successful' && !t.isIncome).name);
    expect([...document.querySelectorAll('.tx-details-action')].map((b) => b.getAttribute('aria-label')))
      .toEqual(['Edit', 'Move to Held & Lent', 'Delete']);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Held & Lent' }));
    expect(screen.getByTestId('reclassify-held-lent')).toBeInTheDocument();
  });

  it('renders the Transactions large title', () => {
    render(
      <TransactionsScreen
        transactions={mockTransactions}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    const title = screen.getByRole('heading', { level: 1, name: 'Transactions' });
    expect(title).toBeInTheDocument();
  });

  it('spots expected salary credit date without displaying a planned debit amount when amount is 0', () => {
    const salarySpotTx = [
      {
        id: 'tx-salary-spot',
        name: 'Expected Monthly Salary',
        status: 'planned',
        origin: 'salary',
        amount: 0,
        plannedAmount: 0,
        isIncome: true,
        plannedDate: '2026-11-28',
        accountId: 'bank-1'
      }
    ];

    render(
      <TransactionsScreen
        transactions={salarySpotTx}
        currencySymbol="₹"
        bankAccounts={mockBankAccounts}
        wallets={mockWallets}
      />
    );

    fireEvent.click(screen.getByTestId('tab-planned'));

    expect(screen.getByText('Expected Monthly Salary')).toBeInTheDocument();
    expect(screen.getAllByText('Sat, 28 Nov').length).toBeGreaterThanOrEqual(1);
    // Does not show a planned debit amount, displays dash/spotting indicator
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('pins overdue planned items on top and groups the rest by day', () => {
    render(<TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} />);
    fireEvent.click(screen.getByTestId('tab-planned'));
    const headers = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headers[0]).toBe('Overdue');
    expect(headers.length).toBeGreaterThan(1);
  });

  it('opens and closes the spending card in place, as one card', () => {
    render(
      <TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts}
        wallets={mockWallets} month={{ year: 2026, month: 10 }} />
    );
    const shelf = screen.getByRole('button', { name: /Spending in October/ });
    expect(shelf).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('img', { name: /% of spending/ })).toBeNull();
    fireEvent.click(shelf);
    expect(shelf).toHaveAttribute('aria-expanded', 'true');
    const card = shelf.closest('.spend-card');
    expect(within(card).getAllByRole('img', { name: /% of spending/ }).length).toBeGreaterThan(0);
    expect(card.querySelectorAll('.spend-card-total')).toHaveLength(1);
    expect(screen.queryByText('Spending by category')).toBeNull();
    fireEvent.click(shelf);
    expect(screen.queryByRole('img', { name: /% of spending/ })).toBeNull();
  });

  it('has search, Paid / Planned and the spending in one card; the spending is only on Paid', () => {
    render(<TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} />);
    const card = within(screen.getByRole('region', { name: 'Search and sections' }));
    expect(card.getByLabelText('Search transactions')).toBeInTheDocument();
    expect(card.getByRole('button', { name: /^Spending in/ })).toBeInTheDocument();
    fireEvent.click(card.getByTestId('tab-planned'));
    expect(card.queryByRole('button', { name: /^Spending in/ })).toBeNull();
    fireEvent.click(card.getByTestId('tab-transactions'));
    expect(card.getByRole('button', { name: /^Spending in/ })).toBeInTheDocument();
  });

  it('sorts and filters from one menu that stays open, and clears with the chips', () => {
    render(<TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} />);
    const trigger = screen.getByRole('button', { name: 'Sort and filter' });
    fireEvent.click(trigger);
    expect(trigger).not.toHaveClass('is-active');
    expect(screen.queryByRole('menuitem', { name: 'Paytm Cash' })).toBeNull(); // folded
    expect(screen.queryByRole('menuitem', { name: /^Status/ })).toBeNull(); // only on Planned

    fireEvent.click(screen.getByRole('menuitem', { name: 'Account: All accounts' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Paytm Cash' }));
    expect(screen.queryByText('Coffee & Snacks')).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Account: Paytm Cash' })).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveClass('is-active');

    fireEvent.click(screen.getByRole('menuitem', { name: 'Sort: Most recent' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Oldest first' }));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove sort Oldest first' }));
    expect(screen.queryByRole('button', { name: /^Remove sort/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Paytm Cash' }));
    expect(screen.getByText('Coffee & Snacks')).toBeInTheDocument();
    expect(trigger).not.toHaveClass('is-active');
  });

  it('draws a long list in steps and starts again when the filter changes', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: `n${i}`, name: `Entry ${i}`, amount: 100, status: 'successful', date: '2026-10-05' }));
    const { container } = render(<TransactionsScreen transactions={many} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} />);
    const rows = () => container.querySelectorAll('.tx-row').length;
    expect(rows()).toBe(30);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (220 left)' }));
    expect(rows()).toBe(130);
    expect(screen.getByTestId('tab-transactions')).toHaveTextContent('250');
    for (let i = 0; i < 2; i += 1) fireEvent.click(screen.getByRole('button', { name: /Show more/ }));
    expect(rows()).toBe(250);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'Entry' } });
    expect(rows()).toBe(30);
  });

  it('offers earlier entries when the server has more', async () => {
    const load = vi.fn().mockResolvedValue();
    render(<TransactionsScreen transactions={mockTransactions} currencySymbol="₹" bankAccounts={mockBankAccounts} wallets={mockWallets} onLoadEarlier={load} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier entries' }));
    expect(load).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Show earlier entries' })).toBeEnabled();
  });

  it('while searching, the spending line makes way and the + stays away until the search ends', async () => {
    render(
      <>
        <TransactionsScreen transactions={mockTransactions} bankAccounts={mockBankAccounts} wallets={mockWallets} />
        <BottomNav activeTab="transactions" onSelectTab={() => {}} />
      </>
    );
    const box = screen.getByLabelText('Search transactions');
    const add = screen.getByRole('button', { name: 'Quick Add Entry' });
    expect(screen.getByText(/^Spending in/)).toBeInTheDocument();
    fireEvent.focus(box);
    await waitFor(() => expect(screen.queryByText(/^Spending in/)).toBeNull());
    expect(add).toHaveClass('is-away');
    fireEvent.change(box, { target: { value: 'coffee' } });
    fireEvent.blur(box);
    await new Promise((r) => setTimeout(r, 300));
    expect(add).toHaveClass('is-away');
    fireEvent.click(screen.getByTitle('Clear search'));
    expect(add).not.toHaveClass('is-away');
    expect(screen.getByText(/^Spending in/)).toBeInTheDocument();
  });

  it('the + stays away while an entry is open', () => {
    render(
      <>
        <TransactionsScreen transactions={mockTransactions} bankAccounts={mockBankAccounts} wallets={mockWallets} />
        <BottomNav activeTab="transactions" onSelectTab={() => {}} />
      </>
    );
    const add = screen.getByRole('button', { name: 'Quick Add Entry' });
    openCard('Coffee & Snacks');
    expect(add).toHaveClass('is-away');
    openCard('Coffee & Snacks');
    expect(add).not.toHaveClass('is-away');
  });
});

describe('groupByDay', () => {
  it('labels today and yesterday, keeps order, pins overdue first', () => {
    const list = [
      { id: 'a', date: '2026-11-23' },
      { id: 'b', date: '2026-11-22' },
      { id: 'c', date: '2026-11-22', derivedStatus: 'overdue' },
      { id: 'd', date: '2026-11-05' },
    ];
    const groups = groupByDay(list, (t) => t.date, '2026-11-23', { pinOverdue: true });
    expect(groups.map((g) => g.label)).toEqual(['Overdue', 'Today · Mon 23', 'Yesterday · Sun 22', 'Thu, 5 Nov']);
    expect(groups[2].items.map((t) => t.id)).toEqual(['b']);
    expect(dayLabel('2026-11-24', '2026-11-23')).toBe('Tomorrow · Tue 24');
  });

  it('names an archived account on an old transfer', () => {
    render(
      <TransactionsScreen
        transactions={[{
          id: 't1', name: 'Inter-Account Transfer', status: 'successful', origin: 'transfer', category: 'Transfer',
          amount: 5000, date: '2026-11-10', accountId: 'b1', destinationAccountId: 'old'
        }]}
        bankAccounts={[{ id: 'b1', name: 'Main' }]}
        archivedAccounts={[{ id: 'old', name: 'Travel cash', type: 'wallet', isArchived: true }]}
      />
    );
    expect(screen.getAllByText(/Main → Travel cash/).length).toBeGreaterThan(0);
  });
});
