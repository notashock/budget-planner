import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const calls = vi.hoisted(() => ({ plan: null, menu: null }));

vi.mock('../api.js', () => ({
  setUnauthorizedHandler: vi.fn(),
  clearApiCache: vi.fn(),
  api: {
    getIrregularReports: vi.fn(),
    getMe: vi.fn(), logout: vi.fn(), getSettings: vi.fn(), updateSettings: vi.fn(),
    getMonths: vi.fn(), getMonthDetail: vi.fn(), getGoals: vi.fn(), getAllAccounts: vi.fn(),
    getBankAccounts: vi.fn(), getWallets: vi.fn(), getGlobalTransactions: vi.fn(),
    getMigrationStatus: vi.fn(), payTransaction: vi.fn(), undoPayment: vi.fn(), cancelTransaction: vi.fn(), undoCancel: vi.fn(), saveSalaryTemplate: vi.fn(), updateMonth: vi.fn(), createItem: vi.fn()
  }
}));
vi.mock('../screens/PlanScreen.jsx', () => ({
  PlanScreen: (props) => {
    calls.plan = props;
    return <div data-testid="plan">{props.month ? `${props.month.year}-${props.month.month}` : 'no month'}{props.monthMenu}</div>;
  }
}));
vi.mock('../components/MonthMenu.jsx', () => ({
  MonthMenu: (props) => {
    calls.menu = props;
    return null;
  }
}));
vi.mock('../components/OnboardingModal.jsx', () => ({ OnboardingModal: () => <div data-testid="onboarding" /> }));

import App from '../App.jsx';
import { api, setUnauthorizedHandler } from '../api.js';
import { ConfirmProvider } from '../components/ui/ConfirmDialog.jsx';

const bank = { id: 'b1', name: 'HDFC', type: 'bank', currentBalance: 1000 };
const now = new Date();
const thisMonth = { id: 'm2', year: now.getFullYear(), month: now.getMonth() + 1, isClosed: false };
const earlier = { id: 'm1', year: now.getFullYear() - 1, month: 3, isClosed: false };
const detail = (month, extra = {}) => ({
  month, items: [], transactions: [], transfers: [], bankAccounts: [bank], wallets: [],
  activeAccountCount: 1, simulation: null, accountSimulations: null, ...extra
});
const offline = () => Object.assign(new Error('Could not reach the server. Check your connection and try again.'), { code: 'NETWORK_ERROR', status: 0 });
const label = (m) => `${m.year}-${m.month}`;
const renderApp = () => render(<ConfirmProvider><App /></ConfirmProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  api.getMe.mockResolvedValue({ user: { id: 'u1', email: 'a@example.com' }, settings: {} });
  // First unclosed month in the list is the earlier one, as for a user who never closed it
  api.getMonths.mockResolvedValue([earlier, thisMonth]);
  api.getMonthDetail.mockImplementation(async (y, m) => detail([earlier, thisMonth].find((x) => x.year === y && x.month === m)));
  api.getGoals.mockResolvedValue([]);
  api.getAllAccounts.mockResolvedValue({ bankAccounts: [bank], wallets: [] });
  api.getGlobalTransactions.mockResolvedValue([]);
  api.getMigrationStatus.mockResolvedValue({ eligible: false });
});

describe('App start-up', () => {
  it('does not show sign-in when the session check gets no answer, and Retry opens the app', async () => {
    api.getMe.mockRejectedValueOnce(offline());
    renderApp();
    expect(await screen.findByText("Can't reach the server")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('plan')).toHaveTextContent(label(thisMonth));
  });

  it('shows sign-in when nobody is signed in', async () => {
    api.getMe.mockResolvedValue({ user: null });
    renderApp();
    await waitFor(() => expect(document.querySelector('input[type="password"]')).toBeTruthy());
  });

  it('goes back to sign-in after signing out', async () => {
    api.logout.mockResolvedValue({});
    renderApp();
    await screen.findByTestId('plan');
    fireEvent.click(screen.getAllByRole('button', { name: 'Account Settings' })[0]);
    fireEvent.click(await screen.findByText('Sign out'));
    await waitFor(() => expect(document.querySelector('input[type="password"]')).toBeTruthy());
  });

  it('goes back to sign-in with a notice when the session ends', async () => {
    renderApp();
    await screen.findByTestId('plan');
    act(() => setUnauthorizedHandler.mock.calls.findLast(([fn]) => fn)[0]());
    expect(await screen.findByText('Your session expired. Please sign in again.')).toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeTruthy();
  });

  it('never shows first-run setup because a load failed', async () => {
    api.getMonths.mockRejectedValue(offline());
    api.getAllAccounts.mockRejectedValue(offline());
    renderApp();
    expect(await screen.findByTestId('load-error-screen')).toBeInTheDocument();
    expect(screen.queryByTestId('onboarding')).toBeNull();

    api.getMonths.mockResolvedValue([thisMonth]);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('plan')).toHaveTextContent(label(thisMonth));
  });

  it('shows first-run setup once the server says there are no accounts', async () => {
    api.getMonths.mockResolvedValue([]);
    api.getAllAccounts.mockResolvedValue({ bankAccounts: [], wallets: [] });
    renderApp();
    expect(await screen.findByTestId('onboarding')).toBeInTheDocument();
  });
});

describe('Without a month', () => {
  it('loads the newest entries and the server totals, and more only when asked', async () => {
    const page = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `Entry ${i}`, status: 'successful', amount: 1, date: '2026-01-01' }));
    api.getMonths.mockResolvedValue([]);
    api.getGlobalTransactions.mockImplementation(async ({ limit }) => page(Math.min(limit, 450)));
    api.getIrregularReports.mockResolvedValue({ runwayMonths: 7 });
    renderApp();
    await waitFor(() => expect(calls.plan?.irregularReport).toEqual({ runwayMonths: 7 }));
    expect(api.getGlobalTransactions).toHaveBeenLastCalledWith({ limit: 300 });

    fireEvent.click(screen.getAllByRole('button', { name: 'Transactions' })[0]);
    for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByRole('button', { name: /Show more/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show earlier entries' })); });
    expect(api.getGlobalTransactions).toHaveBeenLastCalledWith({ limit: 600 });
    expect(screen.queryByRole('button', { name: 'Show earlier entries' })).toBeNull();
  });
});

describe('Month loads', () => {
  const start = async () => {
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
  };

  it('keeps the shown month and says so when another one fails to load', async () => {
    await start();
    api.getMonthDetail.mockRejectedValueOnce(offline());
    await act(async () => { await calls.menu.onSelectMonth(earlier.year, earlier.month); });
    expect(screen.getByTestId('load-error-banner')).toHaveTextContent(`Could not load March ${earlier.year}`);
    expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth));

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(earlier)));
    expect(screen.queryByTestId('load-error-banner')).toBeNull();
  });

  it('says when only the goals failed to load', async () => {
    api.getGoals.mockRejectedValueOnce(offline());
    await start();
    expect(screen.getByTestId('load-error-banner')).toHaveTextContent('Could not load your goals');
  });

  it('does not fetch the accounts again: the month carries them', async () => {
    await start();
    api.getAllAccounts.mockClear();
    api.payTransaction.mockResolvedValue({ id: 't1' });
    await act(async () => { await calls.plan.onPayTransaction('t1', { amount: 1 }); });
    expect(api.getMonthDetail).toHaveBeenCalled();
    expect(api.getAllAccounts).not.toHaveBeenCalled();
  });

  it('ignores a slow older reply', async () => {
    await start();
    let answerSlow;
    api.getMonthDetail.mockImplementationOnce(() => new Promise((resolve) => { answerSlow = () => resolve(detail(earlier)); }));
    await act(async () => {
      const slow = calls.menu.onSelectMonth(earlier.year, earlier.month);
      await calls.menu.onSelectMonth(thisMonth.year, thisMonth.month);
      answerSlow();
      await slow;
    });
    expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth));
  });

  it('an earlier month without accounts is not first-run setup', async () => {
    await start();
    api.getMonthDetail.mockResolvedValueOnce(detail(earlier, { bankAccounts: [], wallets: [] }));
    await act(async () => { await calls.menu.onSelectMonth(earlier.year, earlier.month); });
    expect(screen.getByTestId('plan')).toHaveTextContent(label(earlier));
    expect(screen.queryByTestId('onboarding')).toBeNull();
  });
});

describe('Paying from Plan', () => {
  it('stays on the viewed month, not the first open one', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    api.payTransaction.mockResolvedValue({ transaction: {} });
    await act(async () => { await calls.plan.onPayTransaction('t1', { amount: 100 }); });
    expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth));
  });

  it('moves to the new cycle when paying opened one', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    api.payTransaction.mockResolvedValue({ advancedMonth: earlier });
    await act(async () => { await calls.plan.onPayTransaction('t1', { amount: 100 }); });
    expect(screen.getByTestId('plan')).toHaveTextContent(label(earlier));
  });

  it('offers Undo, which puts the plan back on the account it was planned on', async () => {
    const plan = { id: 't1', name: 'Rent', status: 'planned', amount: 100, accountId: 'b2' };
    api.getMonthDetail.mockResolvedValue(detail(thisMonth, { transactions: [plan] }));
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    api.payTransaction.mockResolvedValue({ ...plan, status: 'successful', accountId: 'b1' });
    await act(async () => { await calls.plan.onPayTransaction('t1', { amount: 100, accountId: 'b1' }); });
    expect(screen.getByTestId('app-toast')).toHaveTextContent('Paid Rent');
    expect(screen.getByRole('button', { name: 'Details' })).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    expect(api.undoPayment).toHaveBeenCalledWith('t1', { accountId: 'b2' });
  });

  it('Details asks what was really paid, and its answer replaces the payment', async () => {
    const plan = { id: 't1', name: 'Rent', status: 'planned', amount: 10000, plannedAmount: 10000, accountId: 'b1' };
    api.getMonthDetail.mockResolvedValue(detail(thisMonth, { transactions: [plan] }));
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    api.payTransaction.mockResolvedValue({ ...plan, status: 'successful' });
    await act(async () => { await calls.plan.onPayTransaction('t1', { amount: 10000 }); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Details' })); });
    expect(api.undoPayment).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Amount paid/), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: /Still owed/ }));
    api.payTransaction.mockRejectedValueOnce(new Error('Not now'));
    await act(async () => { fireEvent.submit(screen.getByTestId('settle-form')); });
    expect(screen.getByText('Not now')).toBeInTheDocument();
    await act(async () => { fireEvent.submit(screen.getByTestId('settle-form')); });
    expect(api.undoPayment).toHaveBeenCalledTimes(1);
    expect(api.payTransaction).toHaveBeenLastCalledWith('t1', expect.objectContaining({ amount: 4000, remainder: expect.objectContaining({ amount: 6000 }) }));
  });

  it('a second tap while the first is being saved pays only once', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    api.payTransaction.mockResolvedValue({ id: 't1' });
    await act(async () => {
      await Promise.all([calls.plan.onPayTransaction('t1', { amount: 1 }), calls.plan.onPayTransaction('t1', { amount: 1 })]);
    });
    expect(api.payTransaction).toHaveBeenCalledTimes(1);
  });

  it('opens the details for income instead of paying at once', async () => {
    api.getMonthDetail.mockResolvedValue(detail(thisMonth, { transactions: [{ id: 't1', name: 'Bonus', status: 'planned', amount: 100, isIncome: true }] }));
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    await act(async () => { await calls.plan.onPayTransaction('t1', { amount: 100 }); });
    expect(screen.getByText('Confirm payment')).toBeInTheDocument();
    expect(api.payTransaction).not.toHaveBeenCalled();
  });

  it('says when a payment failed', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    api.payTransaction.mockRejectedValue(offline());
    await act(async () => { await calls.plan.onPayTransaction('t1', { amount: 100 }); });
    expect(screen.getByTestId('app-toast')).toHaveTextContent('Not marked as paid. Could not reach the server.');
  });
});

describe('Cancelling a plan', () => {
  const open = async (plan) => {
    api.getMonthDetail.mockResolvedValue(detail(thisMonth, { transactions: [plan] }));
    api.cancelTransaction.mockResolvedValue({ id: plan.id, status: 'cancelled' });
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    await act(async () => { await calls.plan.onCancelTransaction(plan); });
  };

  it('cancels at once, and Undo brings the plan back', async () => {
    await open({ id: 't1', name: 'Rent', status: 'planned', amount: 100 });
    expect(api.cancelTransaction).toHaveBeenCalledWith('t1', {});
    expect(screen.getByTestId('app-toast')).toHaveTextContent('Cancelled Rent');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    expect(api.undoCancel).toHaveBeenCalledWith('t1');
  });

  it('asks what happens to the goal it pays for', async () => {
    await open({ id: 't4', name: 'Headphones', status: 'planned', origin: 'goal', goalId: 'g1', amount: 100 });
    expect(api.cancelTransaction).not.toHaveBeenCalled();
    expect(screen.getByText('Cancel scheduled goal')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Keep the goal/i })); });
    expect(api.cancelTransaction).toHaveBeenCalledWith('t4', { goalAction: 'return_to_logged' });
  });

  it('says when it was not cancelled', async () => {
    api.getMonthDetail.mockResolvedValue(detail(thisMonth));
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
    api.cancelTransaction.mockRejectedValue(offline());
    await act(async () => { await calls.plan.onCancelTransaction({ id: 't1', name: 'Rent' }); });
    expect(screen.getByTestId('app-toast')).toHaveTextContent('Not cancelled. Could not reach the server.');
  });
});

describe('A salary for a user without months', () => {
  it('the month menu opens the setup form, and saving it opens the first month', async () => {
    api.getMonths.mockResolvedValue([]);
    api.getSettings.mockResolvedValue({ incomeMode: 'salary' });
    renderApp();
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent('no month'));
    await act(async () => { calls.menu.onOpenRollover(); });
    fireEvent.change(await screen.findByLabelText(/Monthly salary/), { target: { value: '50000' } });
    // An income that may be this salary is asked about first
    api.saveSalaryTemplate.mockRejectedValueOnce(Object.assign(new Error('Maybe'), {
      code: 'SALARY_MAY_BE_LOGGED', details: { entry: { id: 'pay', name: 'Pay', amount: 5050000, date: '2026-12-20' } }
    }));
    await act(async () => { fireEvent.submit(screen.getByTestId('salary-setup-form')); });
    expect(screen.getByRole('alert')).toHaveTextContent('You already logged ₹50,500.00 as “Pay”');
    api.getMonths.mockResolvedValue([thisMonth]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yes, use that entry' })); });
    expect(api.saveSalaryTemplate.mock.calls[0][0]).not.toHaveProperty('loggedSalaryId');
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    expect(api.saveSalaryTemplate).toHaveBeenCalledWith({
      amount: 5000000, expectedCreditDay: now.getDate(), receivingAccountId: 'b1', periodType: 'salary_cycle', effectiveDate: today, markCredited: true, loggedSalaryId: 'pay'
    });
    await waitFor(() => expect(screen.getByTestId('plan')).toHaveTextContent(label(thisMonth)));
  });
});
