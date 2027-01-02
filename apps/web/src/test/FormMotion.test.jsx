import React, { useRef, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntryTypeTabs } from '../components/entry/EntryTypeTabs.jsx';
import { useFormSwitch } from '../hooks/useFormSwitch.js';
import { listenForChips } from '../utils/chipTouch.js';

describe('form chips', () => {
  let stop;
  beforeEach(() => {
    navigator.vibrate = vi.fn();
    stop = listenForChips();
  });
  afterEach(() => {
    stop();
    delete navigator.vibrate;
  });

  it('tick when chosen, not when already chosen, and remember where they were touched', () => {
    render(<><button className="entry-choice-pill">Food</button><button className="entry-choice-pill is-selected">Rent</button></>);
    const food = screen.getByText('Food');
    fireEvent.pointerDown(food, { clientX: 12, clientY: 5 });
    fireEvent.click(food);
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
    expect(food.style.getPropertyValue('--tap-x')).not.toBe('');
    fireEvent.click(screen.getByText('Rent'));
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
  });
});

describe('entry type tabs', () => {
  it('the mark is told which way it goes', () => {
    const tabs = (mode) => (
      <EntryTypeTabs mode={mode} moveTarget="account" moveOptions={[]} currentMoveOption={{ label: 'Transfer' }} handleSwitchMode={() => {}} handleMoveTab={() => {}} />
    );
    const { container, rerender } = render(tabs('log'));
    rerender(tabs('plan'));
    const mark = container.querySelector('.switcher-mark');
    expect(mark.dataset.to).toBe('right');
    expect(mark.parentElement.style.getPropertyValue('--at')).toBe('2');
    rerender(tabs('income'));
    expect(mark.dataset.to).toBe('left');
  });
});

describe('moving from one form to another', () => {
  function Sheet() {
    const sheet = useRef(null);
    const [page, setPage] = useState(0);
    const remember = useFormSwitch(sheet, page);
    return (
      <div ref={sheet}>
        <button onClick={() => { remember(); setPage(1); }}>Next</button>
        <div className="modal-form-scroll-body">
          <div className="entry-single-col">
            <input aria-label="Amount" className="modal-amount-input" />
            <label id="what">{page === 0 ? 'Category' : 'Source'}</label>
          </div>
        </div>
      </div>
    );
  }
  afterEach(() => { delete Element.prototype.animate; });

  it('a hidden copy of the old fields leaves, the amount is not touched', async () => {
    let done;
    const moved = [];
    Element.prototype.animate = function animate() {
      moved.push(this);
      return { finished: new Promise((r) => { done = r; }) };
    };
    render(<Sheet />);
    const amount = screen.getByLabelText('Amount');
    fireEvent.click(screen.getByText('Next'));
    const old = document.querySelector('.form-switch-old');
    expect(old).toHaveTextContent('Category');
    expect(old).toHaveAttribute('aria-hidden', 'true');
    expect(document.querySelectorAll('#what')).toHaveLength(1);
    expect(amount).toHaveFocus();
    expect(moved).not.toContain(amount);
    expect(moved).toContain(screen.getByText('Source'));
    done();
    await vi.waitFor(() => expect(document.querySelector('.form-switch-old')).toBeNull());
  });

  it('changes at once with nothing to animate with', () => {
    render(<Sheet />);
    fireEvent.click(screen.getByText('Next'));
    expect(document.querySelector('.form-switch-old')).toBeNull();
    expect(screen.getByText('Source')).toBeInTheDocument();
    expect(screen.getByLabelText('Amount')).toHaveFocus();
  });
});
