import React, { useId } from 'react';

/**
 * A titled group on a screen: small title, optional trailing action ("See all ›"),
 * then its content (usually a Card or a list of ListRows).
 */
export function Section({ title, action = null, footer = null, className = '', children }) {
  const id = useId();
  return (
    <section className={['ui-section', className].filter(Boolean).join(' ')} aria-labelledby={title ? id : undefined}>
      {(title || action) && (
        <div className="ui-section-head">
          {title && <h2 id={id} className="ui-section-title">{title}</h2>}
          {action}
        </div>
      )}
      {children}
      {footer && <p className="ui-section-footer">{footer}</p>}
    </section>
  );
}
