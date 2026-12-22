import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { YouMenu } from '../components/YouMenu.jsx';

const open = (props = {}) => {
  const view = render(
    <div className="app-sidebar">
      <YouMenu user={{ name: 'Test' }} currentMonth={{ year: 2026, month: 12 }} {...props} />
    </div>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Account Settings' }));
  return view;
};

describe('YouMenu', () => {
  it('opens outside the sidebar, which would cut it off', () => {
    const { container } = open();
    const signOut = screen.getByText('Sign out');
    expect(container.contains(signOut)).toBe(false);
    expect(signOut.closest('.you-menu-panel').style.visibility).not.toBe('hidden');
  });

  it('runs the picked action and closes; a press outside or Escape closes it too', () => {
    const onLogout = vi.fn();
    open({ onLogout });
    fireEvent.mouseDown(screen.getByText('Sign out'));
    fireEvent.click(screen.getByText('Sign out'));
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Sign out')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Account Settings' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Sign out')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Account Settings' }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText('Sign out')).toBeNull();
  });
});
