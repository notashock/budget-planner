import React, { useRef, useState } from 'react';
import { MenuChevron, MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/** A form field that picks one of a list: { value, label, icon?, badge?, sublabel? }. */
export function CustomSelect({
  value,
  onChange,
  options = [],
  placeholder = 'Select an option',
  disabled = false,
  id,
  className = '',
  dataTestId
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const selected = options.find((opt) => String(opt.value) === String(value));

  return (
    <div className={`custom-select-container ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        data-testid={dataTestId}
        className={`app-select-trigger ${open ? 'active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={openWithArrows(() => setOpen(true))}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {selected?.icon && <span className="app-dropdown-icon">{selected.icon}</span>}
        <span className={selected ? 'app-select-value' : 'app-select-placeholder'}>
          {selected ? selected.label : placeholder}
        </span>
        {selected?.badge && <span className="app-dropdown-tag">{selected.badge}</span>}
        <MenuChevron />
      </button>

      <MenuPanel open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} matchWidth role="listbox">
        {options.map((opt) => (
          <MenuItem
            key={opt.value}
            role="option"
            checked={String(opt.value) === String(value)}
            icon={opt.icon}
            tag={opt.badge}
            detail={opt.sublabel}
            onClick={() => {
              onChange?.({ target: { value: opt.value } });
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
