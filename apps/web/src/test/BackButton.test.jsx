import React, { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Sheet } from '../components/ui/Sheet.jsx';
import { useBackLayer } from '../hooks/useBackLayer.js';

const wait = (ms = 60) => act(() => new Promise((r) => setTimeout(r, ms)));
const depth = () => window.history.state?.bpLayer || 0;
const pressBack = async () => {
  window.history.back();
  await wait();
};

function Layered({ onStay }) {
  const [page, setPage] = useState(false);
  const [sheet, setSheet] = useState(false);
  useBackLayer(page, () => setPage(false));
  useBackLayer(Boolean(onStay), () => { onStay?.(); return false; });
  return (
    <>
      <button type="button" onClick={() => setPage(true)}>open page</button>
      <button type="button" onClick={() => setSheet(true)}>open sheet</button>
      {page && <p>the page</p>}
      <Sheet isOpen={sheet} onClose={() => setSheet(false)} title="A sheet"><p>in the sheet</p></Sheet>
    </>
  );
}

describe('Back button', () => {
  it('closes the sheet, then the page under it, one press each', async () => {
    render(<Layered />);
    fireEvent.click(screen.getByText('open page'));
    await wait();
    fireEvent.click(screen.getByText('open sheet'));
    await wait();
    expect(depth()).toBe(2);

    await pressBack();
    await waitFor(() => expect(screen.queryByText('in the sheet')).toBeNull());
    expect(screen.getByText('the page')).toBeInTheDocument();
    await pressBack();
    expect(screen.queryByText('the page')).toBeNull();
    expect(depth()).toBe(0);
  });

  it('closing with the button leaves no extra press behind', async () => {
    render(<Layered />);
    fireEvent.click(screen.getByText('open sheet'));
    await wait();
    expect(depth()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await wait(300);
    expect(depth()).toBe(0);
  });

  it('a layer that asks first stays open and keeps catching Back', async () => {
    const onStay = vi.fn();
    const { unmount } = render(<Layered onStay={onStay} />);
    await wait();
    await pressBack();
    await pressBack();
    expect(onStay).toHaveBeenCalledTimes(2);
    expect(depth()).toBe(1);
    unmount();
    await wait();
    expect(depth()).toBe(0);
  });
});
