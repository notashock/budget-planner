import React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BottomNav } from '../components/BottomNav.jsx';
import { dropPath, liquidReach, waveClip } from '../utils/liquid.js';
import { listenForPresses } from '../utils/pressHaptics.js';

describe('liquid shapes', () => {
  it('the wave pours from the bottom, starts empty and ends covering the screen', () => {
    [0, 0.3, 1].forEach((d) => {
      expect(liquidReach(0, d)).toBe(0);
      expect(liquidReach(1, d)).toBe(1);
    });
    expect(liquidReach(0.4, 0)).toBeGreaterThan(liquidReach(0.4, 0.5));
    expect(liquidReach(0.4, 0.5)).toBeGreaterThan(liquidReach(0.4, 1));
    expect(waveClip(1, 1, 1)).toBe('polygon(0.00% 0.00%, 0.00% 100.00%, 100% 100%, 100% 0%)');
    expect(waveClip(0, -1, 1)).toBe('polygon(0.00% 0.00%, 0.00% 100.00%, 0% 100%, 0% 0%)');
  });

  it('the drop is a plain rounded rectangle at rest and thins in the middle on the way', () => {
    expect(dropPath({ head: 10, tail: 10, width: 60, height: 44 })).toMatch(/^M26\.00 0\.00C\S+ 0\.00 \S+ 0\.00 54\.00 0\.00/);
    const neck = Number(dropPath({ head: 80, tail: 10, width: 60, height: 44 }).match(/C\S+ (\S+)/)[1]);
    expect(neck).toBeGreaterThan(15);
  });
});

describe('swiping the dock', () => {
  const setup = () => {
    const onSelectTab = vi.fn();
    render(<BottomNav activeTab="plan" onSelectTab={onSelectTab} />);
    const nav = screen.getByRole('navigation', { name: 'Tabs' });
    Object.defineProperty(nav, 'clientWidth', { value: 412 }); // 100 px a tab
    const swipe = (...xs) => {
      fireEvent.pointerDown(nav, { clientX: xs[0], button: 0, isPrimary: true });
      xs.slice(1).forEach((x) => fireEvent.pointerMove(nav, { clientX: x, isPrimary: true }));
      fireEvent.pointerUp(nav, { clientX: xs.at(-1), isPrimary: true });
    };
    return { onSelectTab, swipe };
  };

  it('opens the tab it is let go on, and the click after it does nothing', () => {
    const { onSelectTab, swipe } = setup();
    swipe(50, 150, 260);
    expect(onSelectTab.mock.calls).toEqual([['goals']]);
    fireEvent.click(screen.getByTitle('Accounts'), { detail: 1 });
    expect(onSelectTab).toHaveBeenCalledTimes(1);
  });

  it('a short swipe opens the next tab; a shaky press, or one past the end, opens none', () => {
    const { onSelectTab, swipe } = setup();
    swipe(50, 56);
    swipe(50, 10);
    expect(onSelectTab).not.toHaveBeenCalled();
    swipe(50, 90);
    expect(onSelectTab.mock.calls).toEqual([['transactions']]);
  });
});

describe('press haptics', () => {
  let stop;
  afterEach(() => {
    stop?.();
    delete navigator.vibrate;
  });

  it('ticks for a finger on something that can be pressed', () => {
    navigator.vibrate = vi.fn();
    stop = listenForPresses();
    render(<><button type="button">on</button><button type="button" disabled>off</button><p>text</p><label htmlFor="f">name</label><input id="f" /></>);
    const tap = (text, pointerType = 'touch') => {
      const e = new MouseEvent('click', { bubbles: true });
      Object.defineProperty(e, 'pointerType', { value: pointerType });
      fireEvent(screen.getByText(text), e);
    };
    tap('on');
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
    ['off', 'text', 'name'].forEach((t) => tap(t));
    tap('on', 'mouse');
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
  });
});
