import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { AccountPills } from '../components/AccountPills.jsx';

const pills = [
  { id: 'all', label: 'All', amount: '₹90' },
  { id: 'a', label: 'HDFC', amount: '₹50' },
  { id: 'b', label: 'Paytm', amount: '₹40' }
];
const pill = (name) => screen.getByText(name).closest('button');
const edge = (name, side) => parseFloat(pill(name).style.getPropertyValue(`--edge-${side}`) || '0');

describe('AccountPills', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('a held pill pushes its neighbours aside; letting go eases them back without a bounce', () => {
    render(<AccountPills pills={pills} selectedId="all" onSelect={() => {}} />);
    fireEvent.pointerDown(pill('HDFC'), { button: 0 });
    vi.advanceTimersByTime(1000);
    expect(edge('All', 'r')).toBeCloseTo(-7, 1);
    expect(edge('HDFC', 'l')).toBeCloseTo(-7, 1);
    expect(edge('Paytm', 'l')).toBeCloseTo(7, 1);
    expect(edge('Paytm', 'r')).toBe(0);

    fireEvent.pointerUp(pill('HDFC'));
    let lowest = 0;
    for (let i = 0; i < 60; i += 1) {
      vi.advanceTimersByTime(16);
      lowest = Math.min(lowest, edge('Paytm', 'l'));
    }
    expect(edge('Paytm', 'l')).toBeCloseTo(0, 1);
    expect(lowest).toBeGreaterThan(-0.1);
    vi.advanceTimersByTime(1000);
    expect(pill('Paytm').getAttribute('style') || '').not.toContain('--edge');
  });

  it('a click selects and gives a little', () => {
    const onSelect = vi.fn();
    render(<AccountPills pills={pills} selectedId="all" onSelect={onSelect} />);
    fireEvent.click(pill('Paytm'));
    expect(onSelect).toHaveBeenCalledWith('b');
    vi.advanceTimersByTime(48);
    expect(edge('Paytm', 'l')).toBeLessThan(-0.5);
  });

  it('moves nothing with reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<AccountPills pills={pills} selectedId="all" onSelect={() => {}} />);
    fireEvent.pointerDown(pill('HDFC'), { button: 0 });
    fireEvent.click(pill('HDFC'));
    vi.advanceTimersByTime(48);
    expect(edge('HDFC', 'l')).toBe(0);
  });
});
