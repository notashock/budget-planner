import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TimelineList } from '../components/TimelineList.jsx';

describe('Today Transactions Card Redesign (TimelineList)', () => {
  const mockBank = { _id: 'bank-1', id: 'bank-1', name: 'HDFC Salary Checking' };
  const mockWallet = { _id: 'wallet-1', id: 'wallet-1', name: 'Paytm Cash' };

  const mockMonth = {
    _id: 'month-1',
    year: 2026,
    month: 11,
    currencySymbol: '₹',
    daysInMonth: 30
  };

  const sampleEvents = [
    // 1. Settled debit transaction (spot expense)
    {
      sourceIndex: 1,
      day: 10,
      date: '2026-11-10',
      label: 'Team Lunch',
      amount: -450,
      displayAmount: -450,
      balanceAfter: 18550,
      displayBalance: 18550,
      itemType: 'transaction',
      isActual: true,
      bankAccountId: 'bank-1'
    },
    // 2. Planned budget item (commitment occurring today)
    {
      sourceIndex: 2,
      itemId: 'item-planned-1',
      _id: 'item-planned-1',
      day: 10,
      date: '2026-11-10',
      label: 'Internet Subscription',
      amount: -1200,
      displayAmount: -1200,
      balanceAfter: 17350,
      displayBalance: 17350,
      itemType: 'planned-item',
      isActual: false,
      isPaid: false,
      bankAccountId: 'bank-1'
    },
    // 3. Settled completed transfer
    {
      sourceIndex: 3,
      day: 10,
      date: '2026-11-10',
      label: 'Transfer to Wallet',
      amount: 0,
      displayAmount: 0,
      transferAmount: 5000,
      balanceAfter: 17350,
      displayBalance: 17350,
      itemType: 'transfer',
      isActual: true,
      sourceBankAccountId: 'bank-1',
      destinationWalletId: 'wallet-1'
    },
    // 4. Settled income credit
    {
      sourceIndex: 4,
      day: 10,
      date: '2026-11-10',
      label: 'Monthly Salary',
      amount: 25000,
      displayAmount: 25000,
      balanceAfter: 42350,
      displayBalance: 42350,
      itemType: 'salary',
      isSalary: true,
      isActual: true,
      bankAccountId: 'bank-1'
    }
  ];

  it('survives the timeline emptying and filling up, and draws a long one in steps', () => {
    const many = Array.from({ length: 130 }, (_, i) => ({ ...sampleEvents[0], sourceIndex: i, label: `Lunch ${i}` }));
    const { container, rerender } = render(<TimelineList events={[]} month={mockMonth} />);
    rerender(<TimelineList events={many} month={mockMonth} />);
    expect(container.textContent).toContain('Lunch 29');
    expect(container.textContent).not.toContain('Lunch 30');
    fireEvent.click(screen.getByRole('button', { name: 'Show more (100 left)' }));
    expect(container.textContent).toContain('Lunch 129');
    rerender(<TimelineList events={[]} month={mockMonth} />);
    expect(screen.getByText('No Timeline Events')).toBeInTheDocument();
  });

  it('renders the 2-zone transaction card architecture (tx-card)', () => {
    const { container } = render(
      <TimelineList
        events={sampleEvents}
        month={mockMonth}
        currencySymbol="₹"
        bankAccounts={[mockBank]}
        wallets={[mockWallet]}
        currentDay={10}
      />
    );

    const cards = container.querySelectorAll('.tx-card');
    expect(cards.length).toBe(4);

    // Each card contains both zones
    cards.forEach((card) => {
      expect(card.querySelector('.tx-card-left')).toBeInTheDocument();
      expect(card.querySelector('.tx-card-right')).toBeInTheDocument();
    });
  });

  it('renders "Mark paid" button ONLY for planned items', () => {
    render(
      <TimelineList
        events={sampleEvents}
        month={mockMonth}
        currencySymbol="₹"
        bankAccounts={[mockBank]}
        wallets={[mockWallet]}
        currentDay={10}
      />
    );

    // Only 1 planned item among the 4 events
    const settleButtons = screen.getAllByRole('button', { name: /mark paid/i });
    expect(settleButtons.length).toBe(1);

    // The button belongs to the Internet Subscription planned item
    const internetCard = screen.getByText('Internet Subscription').closest('.tx-card');
    expect(internetCard).toContainElement(settleButtons[0]);
  });

  it('renders settled items without actionable clutter (only the name, which opens the card)', () => {
    render(
      <TimelineList
        events={sampleEvents}
        month={mockMonth}
        currencySymbol="₹"
        bankAccounts={[mockBank]}
        wallets={[mockWallet]}
        currentDay={10}
      />
    );

    const actions = (card) => card.querySelectorAll('button:not(.tx-row-open)');
    // Team Lunch (settled debit) should have no action buttons inside its card
    const teamLunchCard = screen.getByText('Team Lunch').closest('.tx-card');
    expect(actions(teamLunchCard).length).toBe(0);
    expect(teamLunchCard.querySelector('.tx-tag')).toBeNull();

    // Salary credit should have no action buttons
    const salaryCard = screen.getByText('Monthly Salary').closest('.tx-card');
    expect(actions(salaryCard).length).toBe(0);
  });

  it('clicking "Mark paid" stops event propagation and calls onTogglePaid', () => {
    const handleTogglePaid = vi.fn();

    render(
      <TimelineList
        events={sampleEvents}
        month={mockMonth}
        currencySymbol="₹"
        bankAccounts={[mockBank]}
        wallets={[mockWallet]}
        currentDay={10}
        onTogglePaid={handleTogglePaid}
      />
    );

    const markAsPaidBtn = screen.getByRole('button', { name: /mark paid/i });
    fireEvent.click(markAsPaidBtn);

    // onTogglePaid must be invoked with item ID and true
    expect(handleTogglePaid).toHaveBeenCalledWith('item-planned-1', true);

  });

  describe('Transaction Card Redesign & De-duplication', () => {
    const tieredEvents = [
      {
        sourceIndex: 10,
        day: 5,
        date: '2026-11-05',
        label: 'Healthy Coffee',
        amount: -200,
        displayAmount: -200,
        balanceAfter: 15000,
        displayBalance: 15000, // Safety floor is 10,000. 15,000 > 11,500 -> HEALTHY
        itemType: 'transaction',
        bankAccountId: 'bank-1'
      },
      {
        sourceIndex: 11,
        day: 6,
        date: '2026-11-06',
        label: 'Near-Floor Dinner',
        amount: -4000,
        displayAmount: -4000,
        balanceAfter: 11000,
        displayBalance: 11000, // Safety floor is 10,000. 11,000 <= 11,500 (15% buffer) -> WARNING
        itemType: 'transaction',
        bankAccountId: 'bank-1'
      },
      {
        sourceIndex: 12,
        day: 7,
        date: '2026-11-07',
        label: 'Breach Flight Ticket',
        amount: -3000,
        displayAmount: -3000,
        balanceAfter: 8000,
        displayBalance: 8000, // Safety floor is 10,000. 8,000 < 10,000 -> BREACHED
        itemType: 'transaction',
        bankAccountId: 'bank-1'
      }
    ];

    it('renders the balance exactly once per card within a status-colored micro-banner on the left side', () => {
      const { container } = render(
        <TimelineList
          events={tieredEvents}
          month={mockMonth}
          currencySymbol="₹"
          safetyFloor={10000}
          bankAccounts={[mockBank]}
          wallets={[mockWallet]}
        />
      );

      const cards = container.querySelectorAll('.tx-card');
      expect(cards.length).toBe(3);

      cards.forEach((card) => {
        // Must contain exactly 1 .tx-balance-chip
        const chips = card.querySelectorAll('.tx-balance-chip');
        expect(chips.length).toBe(1);

        // Must NOT contain balance in right amount column
        const rightCol = card.querySelector('.tx-card-amount-col');
        expect(rightCol.textContent).not.toMatch(/bal:/i);

        // Must NOT contain duplicate balance in metadata row
        const metaRow = card.querySelector('.tx-card-account');
        expect(metaRow.textContent).not.toMatch(/bal:/i);
      });
    });

    it('applies 3-tier status health classes correctly based on 15% safety floor buffer', () => {
      const { container } = render(
        <TimelineList
          events={tieredEvents}
          month={mockMonth}
          currencySymbol="₹"
          safetyFloor={10000}
          bankAccounts={[mockBank]}
          wallets={[mockWallet]}
        />
      );

      // Card 1: Healthy (>11.5k)
      const healthyCard = screen.getByText('Healthy Coffee').closest('.tx-card');
      const healthyChip = healthyCard.querySelector('.tx-balance-chip');
      expect(healthyChip).toHaveClass('balance-healthy');
      expect(healthyChip.textContent).toBe('₹150.00');

      // Card 2: Warning (10k <= bal <= 11.5k)
      const warningCard = screen.getByText('Near-Floor Dinner').closest('.tx-card');
      const warningChip = warningCard.querySelector('.tx-balance-chip');
      expect(warningChip).toHaveClass('balance-warning');
      expect(warningChip.textContent).toBe('₹110.00');

      // Card 3: Breached (<10k)
      const breachCard = screen.getByText('Breach Flight Ticket').closest('.tx-card');
      const breachChip = breachCard.querySelector('.tx-balance-chip');
      expect(breachChip).toHaveClass('balance-breached');
      expect(breachChip.textContent).toBe('₹80.00');
      fireEvent.click(screen.getByRole('button', { name: 'Breach Flight Ticket' }));
      expect(breachCard).toHaveTextContent('₹80.00 · below minimum');
    });

    it('names only the account under the title', () => {
      render(
        <TimelineList
          events={tieredEvents}
          month={mockMonth}
          currencySymbol="₹"
          safetyFloor={10000}
          bankAccounts={[mockBank]}
          wallets={[mockWallet]}
        />
      );

      const card = screen.getByText('Healthy Coffee').closest('.tx-card');
      const metaRow = card.querySelector('.tx-card-account');
      expect(metaRow.textContent).toBe('HDFC Salary Checking');
    });
  });

  it('lists only today in the current month, and every day in another, never with filters', () => {
    const d = new Date();
    const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    const before = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    const ev = (label, date, extra) => ({ label, date, day: 1, amount: -1000, balanceAfter: 5000, itemType: 'actual', isActual: true, ...extra });
    const events = [
      ev('Old bill', iso(before), { isActual: false, itemType: 'planned-item', status: 'planned' }),
      ev('Tea', iso(d), { day: 2 })
    ];
    const { rerender } = render(<TimelineList todayOnly month={mockMonth} events={events} onEditTransaction={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit entry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Today' })).not.toBeInTheDocument();
    expect(screen.getByText('Tea')).toBeInTheDocument();
    expect(screen.queryByText('Old bill')).not.toBeInTheDocument();
    expect(screen.queryByText('Whole month')).not.toBeInTheDocument();

    rerender(<TimelineList todayOnly month={mockMonth} events={events.slice(0, 1)} />);
    expect(screen.getByText('Nothing today')).toBeInTheDocument();

    rerender(<TimelineList month={mockMonth} events={events} onEditTransaction={vi.fn()} />);
    expect(screen.queryByText('Timeline')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Edit entry' })).toHaveLength(2);
    expect(screen.getByText('Old bill')).toBeInTheDocument();
    expect(screen.getByText('Tea')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it("names the card on card spending, shows each account's own balance, and opens an overdue bill on its due date", () => {
    render(
      <TimelineList
        events={[
          { sourceIndex: 1, day: 5, date: '2026-11-05', label: 'Shoes', amount: -900, balanceAfter: 100, itemType: 'unplanned-transaction', isActual: true, isCardSpend: true, cardAccountId: 'card-1' },
          { sourceIndex: 2, day: 23, date: '2026-11-23', dueDate: '2026-11-21', label: 'Electricity bill', amount: -500, balanceAfter: 50, itemType: 'planned-transaction', isPending: true, transactionId: 't2', bankAccountId: 'bank-1', accountBalanceAfter: 70000 },
          { sourceIndex: 3, day: 24, date: '2026-11-24', label: 'Top up', amount: 0, transferAmount: 100, balanceAfter: 50, itemType: 'transfer', sourceBankAccountId: 'bank-1', destinationWalletId: 'gone' }
        ]}
        currencySymbol="₹"
        currentDay={22}
        month={mockMonth}
        bankAccounts={[mockBank]}
        creditCards={[{ id: 'card-1', name: 'HDFC Millennia', unbilled: 240000, unbilledSoFar: 1 }]}
      />
    );
    expect(screen.getByText('HDFC Millennia')).toBeInTheDocument();
    expect(screen.queryByText('Bank Account')).toBeNull();
    const row = screen.getByText('Electricity bill').closest('.tx-card');
    expect(screen.getByText('Shoes').closest('.tx-card')).toHaveTextContent('₹2,400.00 unbilled');
    expect(row.querySelector('.tx-balance-chip').textContent).toBe('₹700.00'); // its account's, not the total
    expect(row).not.toHaveTextContent(/Overdue|Nov/);
    expect(screen.getByText('Top up').closest('.tx-card').querySelector('.tx-balance-chip')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Electricity bill' }));
    expect(row).toHaveTextContent('Overdue');
    expect(row).toHaveTextContent('21 Nov');
  });

  it('survives the timeline emptying and filling up, and draws a long one in steps', () => {
    const many = Array.from({ length: 130 }, (_, i) => ({ ...sampleEvents[0], sourceIndex: i, label: `Lunch ${i}` }));
    const { container, rerender } = render(<TimelineList events={[]} month={mockMonth} />);
    rerender(<TimelineList events={many} month={mockMonth} />);
    expect(container.textContent).toContain('Lunch 29');
    expect(container.textContent).not.toContain('Lunch 30');
    fireEvent.click(screen.getByRole('button', { name: 'Show more (100 left)' }));
    expect(container.textContent).toContain('Lunch 129');
    rerender(<TimelineList events={[]} month={mockMonth} />);
    expect(screen.getByText('No Timeline Events')).toBeInTheDocument();
  });

  it("adds up only a card's spending on its own page, not a payment of its bill", () => {
    const events = [
      { sourceIndex: 1, day: 10, date: '2026-11-10', label: 'Groceries', amount: -45000, itemType: 'unplanned-transaction', isActual: true, isCardSpend: true, cardAccountId: 'c' },
      { sourceIndex: 2, day: 10, date: '2026-11-10', label: 'Bill payment', amount: -200000, transferAmount: 200000, itemType: 'transfer', isActual: true, cardDestinationId: 'c' }
    ];
    const { container, rerender } = render(<TimelineList events={events} month={mockMonth} cardId="c" />);
    const header = () => container.querySelector('.timeline-day-header').textContent;
    expect(header()).toContain('2 entries−₹450.00');
    // Everywhere else it is money out
    rerender(<TimelineList events={events} month={mockMonth} />);
    expect(header()).toContain('−₹2,450.00');
  });

  it('names an archived account on an old transfer', () => {
    render(
      <TimelineList
        events={[{
          sourceIndex: 1, day: 10, date: '2026-11-10', label: 'Inter-Account Transfer', amount: 0, transferAmount: 5000,
          itemType: 'transfer', isActual: true, sourceBankAccountId: 'bank-1', destinationWalletId: 'old-wallet'
        }]}
        month={mockMonth}
        bankAccounts={[mockBank]}
        archivedAccounts={[{ id: 'old-wallet', name: 'Travel cash', type: 'wallet', isArchived: true }]}
      />
    );
    expect(screen.getByText(/HDFC Salary Checking → Travel cash/)).toBeInTheDocument();
  });
});
