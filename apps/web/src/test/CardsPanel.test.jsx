import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CardsPanel } from '../components/CardsPanel.jsx';
import { api } from '../api.js';

vi.mock('../api.js', () => ({
  api: {
    getCards: vi.fn(),
    createCard: vi.fn(),
    updateCard: vi.fn(),
    confirmCardStatement: vi.fn(),
    payCardStatement: vi.fn()
  }
}));

const bank = { id: 'b1', _id: 'b1', name: 'Main', isPrimary: true, type: 'bank' };
const draftCard = {
  id: 'c1', name: 'Visa', statementDay: 20, dueDay: 8, creditLimit: 5000000, outstanding: 210000,
  unbilledSoFar: 50000, cycleEnd: '2026-12-20', cycleDueDate: '2027-01-08', payFromAccountId: 'b1', openingBalance: 0,
  openBill: { statementId: 's1', remaining: 200000, amount: 200000, dueDate: '2026-12-08', isDraft: true },
  statements: [{ id: 's1', isDraft: true, amount: 200000, computedAmount: 200000, newSpend: 180000, cycleStart: '2026-10-21', cycleEnd: '2026-11-20', dueDate: '2026-12-08' }]
};
const payability = {
  score: 20, band: 'over', bandLabel: 'Short', status: 'short', statement: '',
  bills: [
    { kind: 'billed', amount: 200000, dueDate: '2026-12-08', fromFree: 200000, fromSavings: 0, shortfall: 0, status: 'free' },
    { kind: 'next', amount: 400000, dueDate: '2027-01-08', fromFree: 250000, fromSavings: 100000, shortfall: 50000, status: 'short' }
  ],
  money: { date: '2027-01-08', balance: 900000, income: 500000, expenses: 600000, everyday: 250000, everydayRate: 10000, otherCards: 0, savings: 100000, free: 450000 },
  leftBeforeSavings: 120000, leftWithSavings: 220000, rate: 15000
};

describe('CardsPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows what is owed, the bill to confirm and what pays each bill', async () => {
    api.getCards.mockResolvedValue([draftCard]);
    render(<CardsPanel bankAccounts={[bank]} simulationCards={[{ id: 'c1', payability }]} />);
    expect(await screen.findByText('Visa')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Visa/ }));
    expect(screen.getByText(/^Bill ready to check · due /)).toBeInTheDocument();
    expect(screen.getByText(/Bill ready:/)).toBeInTheDocument();
    const tracker = screen.getByTestId('card-payability');
    expect(tracker).toHaveClass('tone-bad');
    expect(tracker).toHaveTextContent('PayabilityShort');
    expect(tracker).toHaveTextContent('BillDue 8 Dec₹2,000Free money₹2,000');
    expect(tracker).toHaveTextContent('Next bill, expectedDue 8 Jan₹4,000Free money₹2,500Savings₹1,000Short₹500');
    expect(tracker).toHaveTextContent('Free money by 8 Jan₹4,500Balance now₹9,000Income+₹5,000Expenses−₹6,000Everyday, ₹100/day−₹2,500Savings−₹1,000');
    expect(tracker).not.toHaveTextContent('Other cards');
    expect(tracker).toHaveTextContent('Left to spend on cardBefore savings₹1,200With savings₹2,200Your pace₹150/day');
  });

  it('lists what is planned on the card apart from what is owed', async () => {
    api.getCards.mockResolvedValue([draftCard]);
    render(<CardsPanel bankAccounts={[bank]} simulationCards={[{ id: 'c1', planned: 30000, plannedPayments: [{ id: 't1', name: 'Music', date: '2026-12-12', amount: 30000 }] }]} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Visa/ }));
    expect(screen.getByText('Owed now').parentElement).toHaveTextContent('₹2,100');
    expect(screen.getByRole('region', { name: 'Planned on Visa' })).toHaveTextContent('Planned on card₹300Music12 Dec₹300');
  });

  it('confirms a bill with the bank amount and logs the difference', async () => {
    api.getCards.mockResolvedValue([draftCard]);
    api.confirmCardStatement.mockResolvedValue({});
    render(<CardsPanel bankAccounts={[bank]} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Visa/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    fireEvent.change(await screen.findByLabelText(/Bill amount/), { target: { value: '2100' } });
    expect(screen.getByText(/difference as card charges/)).toBeInTheDocument();
    fireEvent.submit(screen.getByTestId('confirm-bill-form'));
    await waitFor(() => expect(api.confirmCardStatement).toHaveBeenCalledWith('s1', expect.objectContaining({
      statementAmount: 210000,
      logChargesDifference: true
    })));
  });

  it('leaves the rest unbilled when the bank billed less, unless told to log it', async () => {
    api.getCards.mockResolvedValue([draftCard]);
    api.confirmCardStatement.mockResolvedValue({});
    render(<CardsPanel bankAccounts={[bank]} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Visa/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    fireEvent.change(await screen.findByLabelText(/Bill amount/), { target: { value: '1500' } });
    expect(screen.getByRole('button', { name: /Just update the bill/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.submit(screen.getByTestId('confirm-bill-form'));
    await waitFor(() => expect(api.confirmCardStatement).toHaveBeenCalledWith('s1', expect.objectContaining({
      statementAmount: 150000,
      logChargesDifference: false
    })));
  });

  it('pays the full open bill from the chosen account', async () => {
    api.getCards.mockResolvedValue([{ ...draftCard, openBill: { ...draftCard.openBill, isDraft: false }, statements: [{ ...draftCard.statements[0], isDraft: false }] }]);
    api.payCardStatement.mockResolvedValue({});
    render(<CardsPanel bankAccounts={[bank]} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Visa/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pay bill' }));
    fireEvent.submit(await screen.findByTestId('pay-bill-form'));
    await waitFor(() => expect(api.payCardStatement).toHaveBeenCalledWith('s1', expect.objectContaining({ amount: 200000, fromAccountId: 'b1' })));
  });

  it('will not add a card without the bill and due days', async () => {
    api.getCards.mockResolvedValue([]);
    render(<CardsPanel bankAccounts={[bank]} />);
    fireEvent.click(await screen.findByRole('button', { name: /Add a credit card/ }));
    fireEvent.change(await screen.findByLabelText('Card name'), { target: { value: 'Amex' } });
    fireEvent.submit(screen.getByTestId('card-form'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Bill generation day/);
    expect(api.createCard).not.toHaveBeenCalled();
  });

  it('prompts to generate bill when draft exists and passes recommended plannedDate on confirm', async () => {
    const withRec = {
      ...draftCard,
      openBill: { ...draftCard.openBill, recommendedPayDate: '2026-11-30' }
    };
    api.getCards.mockResolvedValue([withRec]);
    api.confirmCardStatement.mockResolvedValue({});
    render(<CardsPanel bankAccounts={[bank]} />);

    const prompt = await screen.findByTestId('draft-bill-prompt-c1');
    expect(prompt).toHaveTextContent(/Visa bill date \(20 Nov\) passed — generate bill/);

    fireEvent.click(screen.getByRole('button', { name: 'Generate bill' }));
    expect(await screen.findByText(/Recommended: 30 Nov/)).toBeInTheDocument();

    fireEvent.submit(screen.getByTestId('confirm-bill-form'));
    await waitFor(() => expect(api.confirmCardStatement).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ plannedDate: '2026-11-30' })
    ));
  });
});
