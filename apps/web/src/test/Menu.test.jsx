import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { useRef, useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MenuItem, MenuPanel } from '../components/ui/Menu.jsx';
import { placeMenu } from '../components/ui/menuPlacement.js';
import { Sheet } from '../components/ui/Sheet.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';

const phone = { top: 0, left: 0, right: 390, bottom: 800, layoutHeight: 800 };
const box = (left, top, width = 40, height = 30) => ({ left, top, right: left + width, bottom: top + height });

describe('placeMenu', () => {
  it('opens under its trigger, lined up with the asked edge', () => {
    const start = placeMenu({ anchor: box(20, 100), width: 200, height: 150, view: phone });
    expect(start.side).toBe('down');
    expect(start.style).toMatchObject({ left: 20, top: 136 });
    const end = placeMenu({ anchor: box(340, 100), width: 200, height: 150, view: phone, align: 'end' });
    expect(end.style.left).toBe(180);
    // It grows from the middle of the trigger
    expect(end.style.transformOrigin).toBe('180px 0%');
  });

  it('opens above when it does not fit below, and never over the edge of the screen', () => {
    const up = placeMenu({ anchor: box(370, 740), width: 200, height: 150, view: phone });
    expect(up.side).toBe('up');
    expect(up.style.bottom).toBe(66);
    expect(up.style.left).toBe(182);
    expect(up.style.top).toBeUndefined();
  });

  it('stays on its side while open and gets no taller than the room there', () => {
    const anchor = box(20, 600);
    expect(placeMenu({ anchor, width: 200, height: 100, view: phone, side: 'up' }).side).toBe('up');
    expect(placeMenu({ anchor: box(20, 300), width: 200, height: 900, view: phone }).style.maxHeight).toBe(360);
    expect(placeMenu({ anchor: box(20, 200), width: 200, height: 900, view: { ...phone, bottom: 480 } }).style.maxHeight).toBe(236);
  });
});

function Demo({ onClose = () => {}, label = 'One' }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={ref} type="button" onClick={() => setOpen(true)}>Open</button>
      <MenuPanel open={open} onClose={() => { setOpen(false); onClose(); }} anchorRef={ref} role="menu">
        <MenuItem onClick={() => setOpen(false)}>{label}</MenuItem>
      </MenuPanel>
    </>
  );
}

describe('MenuPanel', () => {
  it('stays until its closing animation ends', async () => {
    let finish;
    const original = Element.prototype.getAnimations;
    Element.prototype.getAnimations = () => [{ finished: new Promise((r) => { finish = r; }) }];
    try {
      render(<Demo />);
      fireEvent.click(screen.getByText('Open'));
      fireEvent.click(screen.getByText('One'));
      expect(screen.getByText('One').closest('.app-menu-layer')).toHaveAttribute('data-state', 'closing');
      await act(async () => { finish(); });
      expect(screen.queryByText('One')).toBeNull();
    } finally {
      if (original) Element.prototype.getAnimations = original;
      else delete Element.prototype.getAnimations;
    }
  });

  it('gives the focus back to its trigger', () => {
    render(<Demo />);
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByRole('menu')).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByText('Open')).toHaveFocus();
  });

  it('Escape closes the menu, not the sheet behind it', () => {
    const onClose = vi.fn();
    render(<Sheet isOpen onClose={onClose} title="Form"><Demo /></Sheet>);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog').getAttribute('data-state')).not.toBe('closing');
  });

  it('a press on the menu is not a press on the row that holds it', () => {
    const onRow = vi.fn();
    const onEdit = vi.fn();
    render(<div onClick={onRow}><ActionMenu label="Actions" items={[{ label: 'Edit', onClick: onEdit }]} /></div>);
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
  });
});

describe('one menu for the whole app', () => {
  const src = resolve(import.meta.dirname, '..');
  const files = (dir, ext) => readdirSync(resolve(src, dir), { recursive: true }).map(String)
    .filter((f) => f.endsWith(ext)).map((f) => [f, readFileSync(resolve(src, dir, f), 'utf8')]);

  it('no component draws its own panel or a native select', () => {
    const strays = [...files('components', '.jsx'), ...files('screens', '.jsx')]
      .filter(([, code]) => /<select\b|className=[^>]*app-dropdown-menu/.test(code)).map(([f]) => f)
      .filter((f) => f !== 'ui/Menu.jsx');
    expect(strays).toEqual([]);
  });

  it('only menu.css styles the panel', () => {
    const strays = files('styles', '.css').filter(([f, css]) => !f.endsWith('menu.css') && css.includes('.app-dropdown-')).map(([f]) => f);
    expect(strays).toEqual([]);
  });
});
