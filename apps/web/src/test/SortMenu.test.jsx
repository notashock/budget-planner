import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { SortMenu } from '../components/SortMenu.jsx';

const OPTIONS = [
  { value: 'recent', label: 'Most recent', short: 'Recent' },
  { value: 'oldest', label: 'Oldest first', short: 'Oldest' },
  { value: 'amount-desc', label: 'Amount: high to low', short: 'Amount ↓' }
];

describe('SortMenu', () => {
  it('opens a styled listbox, marks the current option and selects by click', () => {
    const onChange = vi.fn();
    render(<SortMenu value="recent" options={OPTIONS} onChange={onChange} label="Sort transactions" />);

    const trigger = screen.getByRole('button', { name: 'Sort transactions: Most recent' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);

    expect(screen.getByRole('listbox', { name: 'Sort transactions' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Most recent/ })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('option', { name: /Oldest first/ }));
    expect(onChange).toHaveBeenCalledWith('oldest');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('supports keyboard selection and Escape to close', () => {
    const onChange = vi.fn();
    render(<SortMenu value="recent" options={OPTIONS} onChange={onChange} label="Sort" />);

    fireEvent.keyDown(screen.getByRole('button'), { key: 'ArrowDown' });
    // The arrows start at the chosen row and move the focus
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: 'Most recent' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'End' });
    expect(screen.getByRole('option', { name: 'Amount: high to low' })).toHaveFocus();
    fireEvent.click(document.activeElement);
    expect(onChange).toHaveBeenCalledWith('amount-desc');

    fireEvent.keyDown(screen.getByRole('button'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
