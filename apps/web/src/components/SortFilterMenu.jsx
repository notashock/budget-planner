import React, { useRef, useState } from 'react';
import { SortFilterIcon } from './Icons.jsx';
import { MenuGroup, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/**
 * One round button for a list's sort order and filters. Each group folds open
 * inside the menu, one at a time; a pick applies at once and the menu stays, so
 * several can be changed in one go. The button is tinted while anything is set.
 *
 * Groups: { label, value, onChange, options: [{ value, label }] }, where the
 * first option is the one that means "nothing set".
 */
export function SortFilterMenu({ label, groups, className = '' }) {
  const [open, setOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState(null);
  const triggerRef = useRef(null);
  const active = groups.some((g) => g.value !== g.options[0].value);

  const show = () => {
    setOpenGroup(null);
    setOpen(true);
  };

  return (
    <div className={`action-menu sort-filter-menu ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className={`action-menu-trigger ui-icon-btn ui-icon-btn-plain${active ? ' is-active' : ''}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={openWithArrows(show)}
      >
        <SortFilterIcon size={16} />
      </button>
      <MenuPanel open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} align="end" role="menu" aria-label={label}>
        {groups.map((group) => (
          <MenuGroup
            key={group.label}
            {...group}
            open={openGroup === group.label}
            onToggle={() => setOpenGroup((g) => (g === group.label ? null : group.label))}
          />
        ))}
      </MenuPanel>
    </div>
  );
}
