import React, { useRef, useState } from 'react';
import { MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/**
 * A "⋯" button with a small menu of row actions (edit, delete…).
 * Items: { label, onClick, ariaLabel?, danger? }.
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
        {items.map((item, i) => (
          <MenuItem
            key={`${item.label}-${i}`}
            aria-label={item.ariaLabel || item.label}
            danger={item.danger}
            onClick={() => {
              setOpen(false);
              item.onClick();
            }}
          >
            {item.label}
          </MenuItem>
        ))}
      </MenuPanel>
    </div>
  );
}
