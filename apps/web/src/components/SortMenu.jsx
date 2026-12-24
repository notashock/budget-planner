import React, { useRef, useState } from 'react';
import { ArrowRightLeftIcon } from './Icons.jsx';
import { MenuChevron, MenuHeading, MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/** Compact sort control for the search capsule. */
export function SortMenu({ value, options, onChange, label = 'Sort' }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const current = options.find((o) => o.value === value) || options[0];

  return (
    <div className="sort-menu">
      <button
        ref={triggerRef}
        type="button"
        className={`sort-menu-trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current.label}`}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={openWithArrows(() => setOpen(true))}
      >
        <ArrowRightLeftIcon size={12} />
        <span className="sort-menu-current">{current.short || current.label}</span>
        <MenuChevron size={10} />
      </button>

      <MenuPanel open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} align="end" role="listbox" aria-label={label}>
        <MenuHeading>Sort by</MenuHeading>
        {options.map((opt) => (
          <MenuItem
            key={opt.value}
            role="option"
            checked={opt.value === value}
            onClick={() => {
              onChange(opt.value);
              setOpen(false);
            }}
          >
            {opt.label}
          </MenuItem>
        ))}
      </MenuPanel>
    </div>
  );
}
