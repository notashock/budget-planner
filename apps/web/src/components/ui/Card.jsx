import React from 'react';

/**
 * Solid content surface: surface background, hairline border, card radius, no shadow.
 * padding: 'md' (default), 'none' for lists that run edge to edge.
 */
export function Card({ as: Tag = 'section', padding = 'md', className = '', children, ...rest }) {
  return (
    <Tag className={['card', 'ui-card', padding === 'none' ? 'ui-card-flush' : '', className].filter(Boolean).join(' ')} {...rest}>
      {children}
    </Tag>
  );
}
