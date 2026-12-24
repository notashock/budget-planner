import React, { useRef, useState } from 'react';
import { MenuHeading, MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/**
 * A "⋯" button with a small menu: row actions (edit, delete…) and the
 * Transactions filters. Items: { label, onClick, ariaLabel?, danger?, checked? }
 * or { heading } for a section label.
 */
export function ActionMenu({ label, items, className = '', triggerContent = '⋯', tone = 'plain' }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);

  return (
    <div className={`action-menu ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className={`action-menu-trigger ui-icon-btn ui-icon-btn-${tone}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        onKeyDown={openWithArrows(() => setOpen(true))}
      >
        {triggerContent}
      </button>
      <MenuPanel open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} align="end" role="menu" aria-label={label}>
        {items.map((item, i) => (item.heading ? (
          <MenuHeading key={`h-${item.heading}`}>{item.heading}</MenuHeading>
        ) : (
          <MenuItem
            key={`${item.label}-${i}`}
            aria-label={item.ariaLabel || item.label}
            danger={item.danger}
            checked={item.checked}
            onClick={() => {
              setOpen(false);
              item.onClick();
            }}
          >
            {item.label}
          </MenuItem>
        )))}
      </MenuPanel>
    </div>
  );
}
