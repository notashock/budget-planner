import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MonthHealthHero } from '../components/MonthHealthHero.jsx';
import { CashAllocationBar } from '../components/CashAllocationBar.jsx';
import { UnbilledCardsNotice } from '../components/UnbilledCardsNotice.jsx';

describe('SummaryCards components', () => {
  describe('MonthHealthHero', () => {
    const baseVelocity = {
      safeVelocityPerDay: 45000,
      paceStatus: 'stable',
      daysLeft: 12,
      committedUpcomingItems: 500000,
      burnRatePerDay: 30000,
      freeSurplus: 540000
    };

    it('shows one number and one caption line, with no explanation paragraph', () => {
      const { container } = render(
        <MonthHealthHero safeVelocity={baseVelocity} lowestBalance={1600000} safetyFloor={1000000} currencySymbol="₹" />
      );

      expect(screen.getByText('₹450')).toBeInTheDocument();
      expect(screen.getByText(/safe to spend today · 12 days left/)).toBeInTheDocument();
      expect(container.querySelector('.mh-dot.verdict-good')).not.toBeNull();
      expect(screen.queryByText(/of upcoming bills/i)).not.toBeInTheDocument();
      expect(container.textContent.split(/s+/).filter(Boolean).length).toBeLessThanOrEqual(10);
    });

    it('shows what is left, not a daily amount, while the salary is awaited', () => {
      render(
        <MonthHealthHero safeVelocity={{ ...baseVelocity, daysLeft: 1, safeVelocityPerDay: 540000 }} lowestBalance={1600000} safetyFloor={1000000}
          currencySymbol="₹" month={{ isWaiting: true, nextSalary: { expectedDate: '2020-01-01' } }} />
      );
      expect(screen.getByText('₹5,400')).toBeInTheDocument();
      expect(screen.getByText(/left to spend · salary \d+ days late/)).toBeInTheDocument();
      expect(screen.queryByText(/safe to spend/)).not.toBeInTheDocument();
    });

    it('opens the details on tap and says so to screen readers', () => {
      const onToggle = vi.fn();
      render(
        <MonthHealthHero safeVelocity={baseVelocity} lowestBalance={1600000} safetyFloor={1000000}
          currencySymbol="₹" onToggleDetails={onToggle} detailsOpen={false} />
      );

      const hero = screen.getByRole('button', { name: /₹450 safe to spend today, On track, 12 days left. Show details/ });
      expect(hero).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(hero);
      expect(onToggle).toHaveBeenCalledTimes(1);
    });

    it('draws a sparkline with today marked', () => {
      const dailyBalances = [5000, 4000, 4500, 3000].map((balance, i) => ({ day: i + 1, balance }));
      const { container } = render(
        <MonthHealthHero safeVelocity={baseVelocity} dailyBalances={dailyBalances} currentDay={2} currencySymbol="₹" />
      );

      expect(container.querySelector('.mh-spark-plan').getAttribute('points').split(' ')).toHaveLength(4);
      expect(container.querySelector('.mh-spark-past').getAttribute('points').split(' ')).toHaveLength(2);
      expect(container.querySelector('.mh-spark-dot')).not.toBeNull();
    });

    it('marks a projected floor breach and a tight month by colour and in the label', () => {
      const { container, rerender } = render(
        <MonthHealthHero safeVelocity={{ ...baseVelocity, safeVelocityPerDay: 0 }} lowestBalance={600000}
          safetyFloor={1000000} currencySymbol="₹" onToggleDetails={() => {}} />
      );
      expect(container.querySelector('.mh-dot.verdict-critical')).not.toBeNull();
      expect(screen.getByRole('button', { name: /Below minimum/ })).toBeInTheDocument();

      rerender(
        <MonthHealthHero safeVelocity={baseVelocity} lowestBalance={1100000} safetyFloor={1000000}
          currencySymbol="₹" onToggleDetails={() => {}} />
      );
      expect(container.querySelector('.mh-dot.verdict-tight')).not.toBeNull();
      expect(screen.getByRole('button', { name: /Tight month/ })).toBeInTheDocument();
    });
  });

  describe('CashAllocationBar (in the safe to spend card)', () => {
    it('opens Wealth without opening Details', () => {
      const onToggleDetails = vi.fn(), onOpenWealth = vi.fn();
      render(<MonthHealthHero onToggleDetails={onToggleDetails}><CashAllocationBar todayBalance={2040000} onOpenWealth={onOpenWealth} /></MonthHealthHero>);
      fireEvent.click(screen.getByRole('button', { name: 'Open Wealth' }));
      expect(onOpenWealth).toHaveBeenCalledTimes(1);
      expect(onToggleDetails).not.toHaveBeenCalled();
    });

    it('shares the hero card, outside the button that opens Details', () => {
      const onToggleDetails = vi.fn();
      const { container } = render(
        <MonthHealthHero onToggleDetails={onToggleDetails}><CashAllocationBar todayBalance={2040000} /></MonthHealthHero>
      );
      expect(container.querySelector('.month-health-hero > .alloc')).not.toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /safe to spend today/ }));
      expect(onToggleDetails).toHaveBeenCalledOnce();
    });

    it("shows where today's balance goes with legend amounts that add up", () => {
      render(
        <CashAllocationBar todayBalance={2040000} committedUpcomingItems={500000} safetyFloor={1000000}
          freeSurplus={540000} currencySymbol="₹" />
      );

      expect(screen.getByText("After today's bills")).toBeInTheDocument();
      // 20,400 = 5,000 bills + 10,000 kept aside + 5,400 free
      expect(screen.getByText('Upcoming bills')).toBeInTheDocument();
      expect(screen.getByText('₹5,000')).toBeInTheDocument();
      expect(screen.getByText('Savings')).toBeInTheDocument();
      expect(screen.getByText('Free to spend')).toBeInTheDocument();
      expect(screen.getByText('₹5,400')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: /Today's balance split/i })).toBeInTheDocument();
    });

    it('lists what is planned on cards apart from what is owed, outside the bar', () => {
      render(<CashAllocationBar todayBalance={5000000} cardReserve={1000000} cardPlanned={246800} currencySymbol="₹" />);
      expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Owed on cards₹10,000', 'Planned on cards₹2,468', 'Free to spend₹40,000']);
      expect(screen.getByRole('img')).toHaveAccessibleName("Today's balance split: Owed on cards ₹10,000 (20%), Free to spend ₹40,000 (80%)");
    });

    it('shows a shortfall part when bills and the minimum exceed the balance', () => {
      render(
        <CashAllocationBar todayBalance={1200000} committedUpcomingItems={500000} safetyFloor={1000000}
          freeSurplus={0} currencySymbol="₹" />
      );
      expect(screen.getByText('Shortfall')).toBeInTheDocument();
    });

    it("counts this month's goal share in the savings, and says the one thing they are for", () => {
      render(
        <CashAllocationBar todayBalance={2040000} committedUpcomingItems={500000} safetyFloor={1000000}
          goalReserve={200000} freeSurplus={340000} currencySymbol="₹"
          savingsFor={[{ key: 'emergency', label: 'Emergency fund', amount: 1000000, remaining: 4700000 }, { key: 'goal-1', label: 'Phone', amount: 200000, remaining: 0 }]} />
      );

      // 20,400 = 5,000 bills + 12,000 savings (2,000 for a goal) + 3,400 free
      expect(screen.getByText('₹12,000')).toBeInTheDocument();
      expect(screen.getByText('Savings (Emergency fund remaining ₹47,000)')).toBeInTheDocument();
      expect(screen.queryByText(/Phone/)).not.toBeInTheDocument();
      expect(screen.getByText('₹3,400')).toBeInTheDocument();
    });

    it('calls them only savings once nothing needs them', () => {
      render(
        <CashAllocationBar todayBalance={2000000} safetyFloor={1000000} freeSurplus={1000000} currencySymbol="₹"
          savingsFor={[{ key: 'emergency', label: 'Emergency fund', amount: 1000000, remaining: 0 }]} />
      );
      expect(screen.getByText('Savings')).toBeInTheDocument();
    });
  });

  describe('UnbilledCardsNotice', () => {
    it('shows only the amount and the due date', () => {
      render(<UnbilledCardsNotice unbilled={{ amount: 1600000, status: 'savings', dueDate: '2026-12-08', fromFree: 1000000, fromSavings: 400000, fromMinimum: 200000, shortfall: 0 }} currencySymbol="₹" />);
      expect(screen.getByText('₹16,000')).toBeInTheDocument();
      expect(screen.getByText('Due 8 Dec')).toBeInTheDocument();
      expect(screen.getByTestId('unbilled-notice')).toHaveTextContent(/^Unbilled on cards₹16,000Due 8 Dec$/);
    });

    it('shows nothing when nothing is unbilled', () => {
      const { container } = render(<UnbilledCardsNotice unbilled={null} currencySymbol="₹" />);
      expect(container).toBeEmptyDOMElement();
    });
  });
});
