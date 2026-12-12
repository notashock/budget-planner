import React from 'react';

/**
 * An Apple-style on/off switch: a pill track with a round thumb that slides
 * on the spring ease. `label` names it for screen readers.
 */
export function Switch({ checked, onChange, label, id, disabled = false, ...rest }) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`ui-switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
      {...rest}
    >
      <span className="ui-switch-thumb" aria-hidden="true" />
    </button>
  );
}
