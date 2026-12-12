import React from 'react';

/** The option after `value` in `options`, wrapping round. */
export function nextOption(options, value) {
  if (!options.length) return undefined;
  const i = options.findIndex((o) => o.value === value);
  return options[(i + 1) % options.length];
}

/**
 * One button for a small set of options (2 to 4): each tap moves to the next
 * one and wraps round, so the choice takes one control's room instead of a
 * row of segments. Dots underneath show how many options there are and which
 * one is on.
 *
 * options: [{ value, label, icon? }]; `label` names the field for screen
 * readers ("Rollover: Fixed").
 */
export function CycleButton({ options, value, onChange, label, className = '', disabled = false, ...rest }) {
  const current = options.find((o) => o.value === value) || options[0];
  const next = nextOption(options, current?.value);
  const Icon = current?.icon;
  return (
    <button
      type="button"
      className={['ui-cycle', className].filter(Boolean).join(' ')}
      aria-label={label ? `${label}: ${current?.label}` : current?.label}
      title={next && next !== current ? `Tap for ${next.label}` : undefined}
      data-value={String(current?.value)}
      disabled={disabled}
      onClick={() => next && onChange(next.value)}
      {...rest}
    >
      <span className="ui-cycle-main">
        {Icon && <Icon size={14} aria-hidden="true" />}
        <span key={String(current?.value)} className="ui-cycle-label">{current?.label}</span>
      </span>
      {options.length > 1 && (
        <span className="ui-cycle-dots" aria-hidden="true">
          {options.map((o) => <span key={String(o.value)} className={o.value === current?.value ? 'is-on' : ''} />)}
        </span>
      )}
    </button>
  );
}
