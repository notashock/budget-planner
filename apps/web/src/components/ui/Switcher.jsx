import React, { useRef } from 'react';
import { haptics } from '../../utils/haptics.js';

/**
 * The track every switcher sits in, and the mark behind the chosen tab, which
 * is wider than the rest. `at` is the chosen one of `count` children with
 * className "switcher-tab"; the mark's place is worked out from it in ui-kit.css.
 */
export function SwitcherTrack({ count, at, flush = false, as: Tag = 'div', className = '', children, ...rest }) {
  const last = useRef({ at, to: 'right' });
  if (last.current.at !== at) last.current = { at, to: at > last.current.at ? 'right' : 'left' };
  return (
    <Tag
      className={['switcher', flush && 'is-flush', className].filter(Boolean).join(' ')}
      style={{ '--tabs': count, '--at': at }}
      {...rest}
    >
      <span className="switcher-mark" data-to={last.current.to} aria-hidden="true" />
      {children}
    </Tag>
  );
}

/**
 * The app's one switcher (Android: widgets/switcher.dart), for two to four choices.
 * options: [{ value, label, icon?, trailing?, props? }]; an icon shows on the
 * chosen tab. `role` is "tablist" when it changes what is shown below, else "radiogroup".
 */
export function Switcher({ label, options, value, onChange, role = 'radiogroup', disabled = false, ...rest }) {
  const tabs = role === 'tablist';
  return (
    <SwitcherTrack count={options.length} at={options.findIndex((o) => o.value === value)} role={role} aria-label={label} {...rest}>
      {options.map(({ value: v, label: text, icon: Icon, trailing, props }) => {
        const on = v === value;
        return (
          <button
            key={String(v)}
            type="button"
            role={tabs ? 'tab' : 'radio'}
            {...{ [tabs ? 'aria-selected' : 'aria-checked']: on }}
            className={`switcher-tab ${on ? 'active' : ''}`}
            disabled={disabled}
            onClick={() => {
              if (on) return;
              haptics.select();
              onChange(v);
            }}
            {...props}
          >
            {Icon && <Icon size={14} />}
            <span>{text}</span>
            {trailing}
          </button>
        );
      })}
    </SwitcherTrack>
  );
}
