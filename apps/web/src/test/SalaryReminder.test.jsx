import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { SalaryReminder, LogSalarySheet } from '../components/SalaryReminder.jsx';
import { api } from '../api.js';
import { PlanScreen } from '../screens/PlanScreen.jsx';

// ADR 0099: Plan says when the salary is expected, and logs it from there
const month = {
  year: 2026, month: 12, startDate: '2026-11-30', endDate: '2027-01-03', currencySymbol: '₹', safetyFloor: 0, incomeAmount: 8000000,
  nextSalary: { expectedDate: '2026-12-30', opensOn: '2026-12-25', closesOn: '2027-01-04', state: 'open' }
};
const banks = [
  { _id: 'bank-1', name: 'Main', openingBalance: 5000000, isPrimary: true },
  { _id: 'bank-2', name: 'Second', openingBalance: 0 }
];

describe('Salary reminder', () => {
  it.each([
    ['2026-12-26', null],
    ['2026-12-27', 'Salary expected in 3 days'],
    ['2026-12-29', 'Salary expected tomorrow'],
    ['2026-12-30', 'Salary expected today'],
    ['2027-01-02', 'Salary not logged yet']
  ])('on %s says %s', (today, title) => {
    render(<SalaryReminder month={month} today={today} onLogSalary={() => {}} />);
    const card = screen.queryByTestId('salary-reminder');
    if (!title) return expect(card).toBeNull();
    expect(card).toHaveTextContent(title);
    expect(card).toHaveTextContent('₹80,000');
    return undefined;
  });

  it('needs a month that is waiting for a salary', () => {
    render(<SalaryReminder month={{ ...month, nextSalary: undefined }} today="2026-12-30" />);
    expect(screen.queryByTestId('salary-reminder')).toBeNull();
  });

  describe('on Plan', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date('2027-01-01T06:00:00Z'));
      vi.spyOn(api, 'getBreakdown').mockReturnValue(new Promise(() => {}));
    });
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
    const plan = (props) => render(
      <PlanScreen month={month} items={[]} simulation={{ todayBalance: 0, events: [], dailyBalances: [], cards: [] }} bankAccounts={banks} onOpenUnifiedEntry={() => {}} {...props} />
    );

    it('is there after the payday until the salary is logged', () => {
      const onLogSalary = vi.fn();
      plan({ onLogSalary });
      fireEvent.click(within(screen.getByTestId('salary-reminder')).getByRole('button', { name: 'Log salary' }));
      expect(onLogSalary).toHaveBeenCalled();
    });

    it('is not in a preview month', () => {
      plan({ onLogSalary: vi.fn(), isPreview: true });
      expect(screen.queryByTestId('salary-reminder')).toBeNull();
    });
  });
});

describe('Log salary sheet', () => {
  const window = { ...month.nextSalary, period: { year: 2027, month: 1 }, amount: 8000000, minimumBalance: 1000000, accountId: 'bank-2' };
  const open = (over = {}, onLog = vi.fn().mockResolvedValue({})) => {
    const onClose = vi.fn();
    render(<LogSalarySheet isOpen onClose={onClose} bankAccounts={banks} loadSalaryWindow={async () => ({ ...window, ...over })} onLog={onLog} />);
    return { onLog, onClose };
  };
  const submit = () => fireEvent.click(within(screen.getByTestId('log-salary-sheet')).getByRole('button', { name: 'Log salary' }));

  it('starts from the usual salary and logs it in the next cycle', async () => {
    const { onLog, onClose } = open();
    await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toHaveValue(80000));
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '82000.50' } });
    submit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [period, body] = onLog.mock.calls[0];
    expect(period).toEqual({ year: 2027, month: 1 });
    expect(body).toMatchObject({ amount: 8200050, bankAccountId: 'bank-2' });
    // An untouched minimum balance is the server's to work out (ADR 0084)
    expect(body).not.toHaveProperty('safetyFloor');
    expect(body).not.toHaveProperty('late');
  });

  it('says it is late when the window is over, and sends a minimum balance that was typed', async () => {
    const { onLog } = open({ state: 'late' });
    await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toHaveValue(80000));
    fireEvent.change(screen.getByLabelText(/^Minimum balance/), { target: { value: '12000' } });
    submit();
    await waitFor(() => expect(onLog).toHaveBeenCalled());
    expect(onLog.mock.calls[0][1]).toMatchObject({ late: true, safetyFloor: 1200000 });
  });

  it('keeps what was typed and says why when it fails', async () => {
    const { onClose } = open({}, vi.fn().mockRejectedValue(new Error('No connection')));
    await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toHaveValue(80000));
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Amount/)).toHaveValue(80000);
  });
});
