import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppToast } from '../components/AppToast.jsx';
import { TimelineList } from '../components/TimelineList.jsx';
import { Fold } from '../components/motion/Fold.jsx';
import { MotionList } from '../components/motion/MotionList.jsx';
import { SPRINGS, springAt, springEasing } from '../components/motion/springs.js';
import { TransactionsScreen } from '../screens/TransactionsScreen.jsx';
import { localTodayIso } from '../utils/localDate.js';

describe('springs', () => {
  it('motion.css holds the springs this file works out', () => {
    const css = readFileSync(resolve(__dirname, '../styles/motion.css'), 'utf8');
    expect(css).toContain(`--spring: ${springEasing(SPRINGS.spatial)};`);
    expect(css).toContain(`--spring-fast: ${springEasing(SPRINGS.spatialFast)};`);
    expect(css).toContain(`--dur-spring: ${SPRINGS.spatial.ms}ms;`);
    expect(css).toContain(`--dur-spring-fast: ${SPRINGS.spatialFast.ms}ms;`);
  });

  it('pass their target a little, and have settled when their time is up', () => {
    for (const [spring, most] of [[SPRINGS.spatial, 1.02], [SPRINGS.spatialFast, 1.1]]) {
      const at = Array.from({ length: 100 }, (_, i) => springAt(spring, (i / 100) * (spring.ms / 1000)));
      expect(at[0]).toBe(0);
      expect(Math.max(...at)).toBeGreaterThan(1.01);
      expect(Math.max(...at)).toBeLessThan(most);
      expect(Math.abs(springAt(spring, spring.ms / 1000) - 1)).toBeLessThan(0.01);
    }
  });
});

describe('transaction cards', () => {
  const tx = { _id: 't1', name: 'Coffee', amount: 45000, date: '2026-10-15', status: 'successful', origin: 'spot', category: 'Food', accountId: 'b1', location: 'Indiranagar', note: 'With Ravi' };
  const bill = { _id: 't2', name: 'Broadband', amount: 150000, plannedAmount: 150000, plannedDate: '2026-10-21', status: 'planned', derivedStatus: 'due', origin: 'planned', category: 'Bills', accountId: 'b1' };
  const show = (props) => render(
    <TransactionsScreen transactions={[tx, { ...tx, _id: 't3', name: 'Lunch', location: undefined }, bill]} bankAccounts={[{ _id: 'b1', name: 'HDFC' }]} {...props} />
  );
  const card = (name) => screen.getByRole('button', { name }).closest('.tx-row');

  it('open in place with the details and actions, one at a time', () => {
    const onDeleteTransaction = vi.fn();
    show({ onDeleteTransaction });
    fireEvent.click(screen.getByRole('button', { name: 'Coffee' }));
    const coffee = within(card('Coffee'));
    expect(coffee.getByText('Indiranagar')).toBeInTheDocument();
    expect(coffee.getByText('With Ravi')).toBeInTheDocument();
    fireEvent.click(coffee.getByRole('button', { name: 'Delete' }));
    expect(onDeleteTransaction).toHaveBeenCalledWith('t1');

    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }));
    expect(screen.getByRole('button', { name: 'Coffee' })).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelectorAll('.tx-details')).toHaveLength(1);
    expect(within(card('Lunch')).queryByText('Place')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }));
    expect(document.querySelector('.tx-details')).toBeNull();
  });

  it('a planned one can be edited or cancelled there; a preview only shows it', () => {
    const onEditTransaction = vi.fn();
    const onCancelTransaction = vi.fn();
    const { unmount } = show({ onEditTransaction, onCancelTransaction });
    fireEvent.click(screen.getByTestId('tab-planned'));
    fireEvent.click(screen.getByRole('button', { name: 'Broadband' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel payment' }));
    expect(onEditTransaction).toHaveBeenCalledWith(bill);
    expect(onCancelTransaction).toHaveBeenCalledWith(bill);
    unmount();

    show({ isReviewMode: true });
    fireEvent.click(screen.getByRole('button', { name: 'Coffee' }));
    expect(document.querySelector('.tx-details-actions')).toBeNull();
  });

  it("Plan's paid entries of today open for viewing only", () => {
    const today = localTodayIso();
    render(
      <TimelineList
        todayOnly
        events={[{ date: today, day: 1, label: 'Tea', itemType: 'actual-transaction', isActual: true, amount: -2000, balanceAfter: 9000, transactionId: 't9' }]}
        transactions={[{ _id: 't9', name: 'Tea', category: 'Food', location: 'Office' }]}
        onEditTransaction={vi.fn()}
        onCancelTransaction={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tea' }));
    expect(screen.getByText('Office')).toBeInTheDocument();
    expect(screen.getByText('Balance after')).toBeInTheDocument();
    expect(document.querySelector('.tx-details-actions')).toBeNull();
  });
});

describe('with animations', () => {
  let animated;
  beforeEach(() => {
    vi.useFakeTimers();
    animated = [];
    Element.prototype.animate = function animate(frames) {
      animated.push([this.textContent, Object.keys(frames[0]).join()]);
      return { finished: new Promise((done) => { setTimeout(done, 200); }) };
    };
  });
  afterEach(() => {
    delete Element.prototype.animate;
    vi.useRealTimers();
  });

  const list = (names, still) => (
    <MotionList version={names.join()} still={still}>
      <ul>{names.map((n) => <li key={n} data-row={n} data-value={n} id={n}>{n}</li>)}</ul>
    </MotionList>
  );

  it('a removed row leaves a picture of itself, out of reach, until it has faded', async () => {
    const { rerender } = render(list(['a', 'b', 'c']));
    rerender(list(['a', 'c', 'd']));
    const ghost = document.querySelector('.motion-ghost');
    expect(ghost).toHaveTextContent('b');
    expect(ghost).toHaveAttribute('aria-hidden', 'true');
    expect(document.getElementById('b')).toBeNull();
    expect(animated).toContainEqual(['d', 'opacity,transform']);
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(document.querySelector('.motion-ghost')).toBeNull();
  });

  it('another list, or many changes at once, is just drawn', () => {
    const { rerender } = render(list(['a', 'b'], 1));
    rerender(list(['c'], 2));
    rerender(list(Array.from({ length: 20 }, (_, i) => `n${i}`), 2));
    expect(animated).toEqual([]);
    expect(document.querySelector('.motion-ghost')).toBeNull();
  });

  it('a fold keeps its contents until it has closed', async () => {
    const { rerender } = render(<Fold open><p>in</p></Fold>);
    rerender(<Fold open={false} />);
    expect(screen.getByText('in').closest('.fold')).toHaveAttribute('aria-hidden', 'true');
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.queryByText('in')).toBeNull();
  });

  it('a message is felt once: one tap when done, two when it failed', async () => {
    navigator.vibrate = vi.fn();
    const { rerender } = render(<AppToast toast={{ id: 1, message: 'Paid Rent' }} />);
    rerender(<AppToast toast={{ id: 2, message: 'Not paid', failed: true }} />);
    expect(navigator.vibrate.mock.calls).toEqual([[12], [[24, 60, 24]]]);
    rerender(<AppToast toast={null} />);
    expect(screen.getByText('Not paid').closest('.app-toast')).toHaveClass('is-leaving');
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(screen.queryByText('Not paid')).toBeNull();
    delete navigator.vibrate;
  });
});
