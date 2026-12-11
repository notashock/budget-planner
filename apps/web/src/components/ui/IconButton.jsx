import React from 'react';

/**
 * Icon-only button: a 32px visual circle inside a 44px touch target.
 * `label` is required: it is the accessible name (and the tooltip).
 * Tones: plain (default), tinted (brand tint, for a screen's add button).
 */
export const IconButton = React.forwardRef(function IconButton(
  { label, tone = 'plain', size = 'md', className = '', type = 'button', children, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={['ui-icon-btn', `ui-icon-btn-${tone}`, size === 'sm' ? 'ui-icon-btn-sm' : '', className].filter(Boolean).join(' ')}
      {...rest}
    >
      {children}
    </button>
  );
});
