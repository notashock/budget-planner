import React, { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CycleButton, nextOption } from '../components/ui/CycleButton.jsx';

const OPTS = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }, { value: 'c', label: 'Gamma' }];

function Harness() {
  const [v, setV] = useState('a');
  return <CycleButton label="Pick" options={OPTS} value={v} onChange={setV} />;
}

describe('CycleButton', () => {
  it('nextOption wraps round', () => {
    expect(nextOption(OPTS, 'a').value).toBe('b');
    expect(nextOption(OPTS, 'c').value).toBe('a');
    expect(nextOption([], 'a')).toBeUndefined();
  });

  it('moves to the next option on each tap and names the field', () => {
    render(<Harness />);
    const btn = () => screen.getByRole('button', { name: /^Pick:/ });
    expect(btn()).toHaveAccessibleName('Pick: Alpha');
    expect(btn()).toHaveAttribute('title', 'Tap for Beta');
    fireEvent.click(btn());
    expect(btn()).toHaveAccessibleName('Pick: Beta');
    fireEvent.click(btn());
    fireEvent.click(btn());
    expect(btn()).toHaveAccessibleName('Pick: Alpha');
    expect(btn().querySelectorAll('.ui-cycle-dots > span')).toHaveLength(3);
  });
});
