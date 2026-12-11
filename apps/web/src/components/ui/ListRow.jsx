import React from 'react';

/**
 * One row of a grouped list: leading icon, title, caption, value (usually an
 * <Amount>), trailing control (chevron, checkbox, ⋯ menu).
 * Pass onClick to make the whole row a button; trailing controls stay separate.
 */
export function ListRow({ leading = null, title, caption = null, value = null, trailing = null, onClick, className = '', ...rest }) {
  const content = (
    <>
      {leading && <span className="ui-row-leading" aria-hidden="true">{leading}</span>}
      <span className="ui-row-text">
        <span className="ui-row-title">{title}</span>
        {caption && <span className="ui-row-caption">{caption}</span>}
      </span>
      {value !== null && <span className="ui-row-value">{value}</span>}
    </>
  );
  return (
    <div className={['ui-row', onClick ? 'ui-row-interactive' : '', className].filter(Boolean).join(' ')} {...rest}>
      {onClick ? (
        <button type="button" className="ui-row-main" onClick={onClick}>{content}</button>
      ) : (
        <div className="ui-row-main">{content}</div>
      )}
      {trailing && <span className="ui-row-trailing">{trailing}</span>}
    </div>
  );
}

/** A rounded group of ListRows with hairlines between them. */
export function ListGroup({ className = '', children, ...rest }) {
  return <div role="list" className={['ui-list', className].filter(Boolean).join(' ')} {...rest}>{children}</div>;
}
