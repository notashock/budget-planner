import React, { useState } from 'react';
import { formatDisplayDate } from '@budget/engine';
import { Fold } from './motion/Fold.jsx';

export function Section({ title, total = null, children }) {
  return (
    <section className="acct-section" aria-label={title}>
      <div className="wealth-section-head">
        <h2 className="acct-section-title">{title}</h2>
        {total !== null && <span className="wealth-section-total tabular-nums">{total}</span>}
      </div>
      {children}
    </section>
  );
}

/** A day, with its year unless it is this one. */
export const dayOf = (iso) => `${formatDisplayDate(iso, false)}${iso.slice(0, 4) === String(new Date().getFullYear()) ? '' : ` ${iso.slice(0, 4)}`}`;

/** The figures behind a row, as the server words them: { label, amount | text, note?, date?, on? }. */
export function Lines({ lines, money, link = null, onLink = null }) {
  return (
    <>
      <ul className="wealth-lines">
        {lines.map(({ label, amount, text, note, date, on, isTotal }, i) => {
          const small = [note, date && `by ${dayOf(date)}`, on && dayOf(on)].filter(Boolean).join(' · ');
          return (
            <li key={`${label}-${i}`} className={isTotal ? 'is-total' : undefined}>
              <span>{label}{small && <small>{small}</small>}</span>
              <strong className="tabular-nums">{amount === undefined ? text : money(amount)}</strong>
            </li>
          );
        })}
      </ul>
      {onLink && <button type="button" className="wealth-link" onClick={onLink}>{link} <span aria-hidden="true">›</span></button>}
    </>
  );
}

/** A row that does something (`onClick`), opens in place to its `children`, or only says it. */
export function Row({ Icon, tone = '', title, caption = null, amount, onClick = null, children = null }) {
  const [open, setOpen] = useState(false);
  const act = onClick || (children && (() => setOpen(!open)));
  const inner = (
    <>
      <span className={`acct-row-icon ${tone}`} aria-hidden="true"><Icon size={16} /></span>
      <span className="acct-row-main">
        <span className="acct-row-title">{title}</span>
        {caption && <span className="acct-row-caption"><span className="acct-row-caption-text">{caption}</span></span>}
      </span>
      <span className="acct-row-balance tabular-nums">{amount}</span>
      <span className={`acct-row-chev${open ? ' open' : ''}`} aria-hidden="true">{act ? '›' : ''}</span>
    </>
  );
  return (
    <li>
      {act
        ? <button type="button" className="acct-row" aria-expanded={children ? open : undefined} onClick={act}>{inner}</button>
        : <div className="acct-row is-static">{inner}</div>}
      {children && <Fold open={open}><div className="wealth-inside">{children}</div></Fold>}
    </li>
  );
}
