import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { YouMenu } from '../components/YouMenu.jsx';
import { AppSidebar } from '../components/AppSidebar.jsx';
import { BottomNav } from '../components/BottomNav.jsx';
import { ScreenHeader } from '../components/ScreenHeader.jsx';

describe("Consistent navigation and page titles", () => {
  it("uses the same tab order on phone and desktop: Plan, Transactions, Wealth, Accounts", () => {
    const { container: desktop } = render(<AppSidebar activeTab="plan" onSelectTab={vi.fn()} />);
    const desktopOrder = Array.from(desktop.querySelectorAll('nav button'))
      .map((b) => b.textContent.trim())
      .filter((t) => ['Plan', 'Transactions', 'Wealth', 'Accounts'].includes(t));

    const { container: phone } = render(<BottomNav activeTab="plan" onSelectTab={vi.fn()} />);
    const phoneOrder = Array.from(phone.querySelectorAll('.nav-tab'))
      .map((b) => b.textContent.trim())
      .filter((t) => ['Plan', 'Transactions', 'Wealth', 'Accounts'].includes(t));

    expect(desktopOrder).toEqual(['Plan', 'Transactions', 'Wealth', 'Accounts']);
    expect(phoneOrder).toEqual(desktopOrder);
  });

  it("floats add above the phone dock and shows You on Plan only", () => {
    const onOpen = vi.fn();
    const props = { onSelectTab: vi.fn(), onOpenUnifiedEntry: onOpen, youMenu: <button type="button">You</button> };
    const { container, rerender } = render(<BottomNav activeTab="plan" {...props} />);
    const names = within(screen.getByRole('navigation')).getAllByRole('button').map((b) => b.getAttribute('aria-label') || b.textContent);
    expect(names).toEqual(['Plan', 'Transactions', 'Wealth', 'Accounts']);
    fireEvent.click(screen.getByRole('button', { name: 'Quick Add Entry' }));
    expect(onOpen).toHaveBeenCalledWith('log');
    expect(screen.getByRole('button', { name: 'You' })).toBeInTheDocument();

    rerender(<BottomNav activeTab="goals" {...props} />);
    expect(screen.queryByRole('button', { name: 'You' })).not.toBeInTheDocument();
    expect(container.querySelector('.nav-tab.active').textContent).toBe('Wealth');
  });

  it("tucks add away while scrolling down, and brings it back on scrolling up or changing tab", () => {
    const props = { onSelectTab: vi.fn(), onOpenUnifiedEntry: vi.fn() };
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(4000);
    const scrollTo = (y) => {
      window.scrollY = y;
      fireEvent.scroll(window);
    };
    const { rerender } = render(<BottomNav activeTab="plan" {...props} />);
    const add = screen.getByRole('button', { name: 'Quick Add Entry' });
    expect(add).not.toHaveClass('is-away');
    scrollTo(200);
    expect(add).toHaveClass('is-away');
    scrollTo(150);
    expect(add).not.toHaveClass('is-away');
    scrollTo(400);
    expect(add).toHaveClass('is-away');
    rerender(<BottomNav activeTab="goals" {...props} />);
    expect(add).not.toHaveClass('is-away');
    scrollTo(0);
    vi.restoreAllMocks();
  });

  it("offers the next month instead of add while a closed month is open", () => {
    const onOpenRollover = vi.fn();
    render(<BottomNav activeTab="plan" onSelectTab={vi.fn()} isReviewMode hasActivePlanningMonth={false} onOpenRollover={onOpenRollover} nextMonthLabel="January" />);
    expect(screen.queryByRole('button', { name: 'Quick Add Entry' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start January' }));
    expect(onOpenRollover).toHaveBeenCalled();
  });

  it("selects an account on Plan from the sidebar list", () => {
    const onSelectTab = vi.fn();
    const onSelectAccount = vi.fn();
    render(
      <AppSidebar
        activeTab="goals"
        onSelectTab={onSelectTab}
        onSelectAccount={onSelectAccount}
        accounts={[{ _id: 'b1', name: 'HDFC', currentBalance: 3400000 }]}
        month={{ currencySymbol: '₹' }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /HDFC/ }));
    expect(onSelectAccount).toHaveBeenCalledWith('b1');
    expect(onSelectTab).toHaveBeenCalledWith('plan');
  });

  it("opens the AI assistant from the profile menu", () => {
    const onSelectTab = vi.fn();
    render(
      <YouMenu
        months={[]}
        currentMonth={null}
        user={{ name: 'Test', email: 'test@example.com' }}
        activeTab="plan"
        onSelectTab={onSelectTab}
      />
    );
    fireEvent.click(screen.getByLabelText('Account Settings'));
    fireEvent.click(screen.getByTestId('open-assistant-btn'));
    expect(onSelectTab).toHaveBeenCalledWith('assistant');
  });

  it('offers "Sign out everywhere" beside "Sign out"', () => {
    const onLogout = vi.fn();
    const onLogoutEverywhere = vi.fn();
    render(<YouMenu user={{ email: 'test@example.com' }} onLogout={onLogout} onLogoutEverywhere={onLogoutEverywhere} />);
    fireEvent.click(screen.getByLabelText('Account Settings'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out everywhere' }));
    expect(onLogoutEverywhere).toHaveBeenCalledTimes(1);
    expect(onLogout).not.toHaveBeenCalled();
  });

  it("renders one h1 large title and its actions", () => {
    render(<ScreenHeader title="Goals" actions={<button type="button">Add</button>} />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Goals');
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });
});
