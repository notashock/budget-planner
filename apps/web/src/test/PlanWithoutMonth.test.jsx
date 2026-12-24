import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlanScreen } from '../screens/PlanScreen.jsx';

describe('Plan without a month', () => {
  it('lists the planned payments due today, and pays one in a tap', () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const onPayTransaction = vi.fn();
    const plan = { status: 'planned', origin: 'planned', accountId: 'b1', isIncome: false };
    render(
      <PlanScreen
        month={null}
        settings={{ incomeMode: 'irregular' }}
        bankAccounts={[{ id: 'b1', name: 'Main', currentBalance: 100000 }]}
        transactions={[
          { ...plan, id: 'p1', name: 'Phone bill', amount: 30000, plannedAmount: 30000, date: today, plannedDate: today },
          { ...plan, id: 'p2', name: 'Far bill', amount: 1, date: '2099-01-01', plannedDate: '2099-01-01' }
        ]}
        onPayTransaction={onPayTransaction}
      />
    );
    expect(screen.getByText('Due today')).toBeInTheDocument();
    expect(screen.queryByText('Far bill')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark Phone bill as paid' }));
    expect(onPayTransaction).toHaveBeenCalledWith('p1', { amount: 30000, date: today, accountId: 'b1' });
  });
});
