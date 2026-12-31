import React, { useEffect, useState } from 'react';
import { PLAN_RULES, formatDisplayDate } from '@budget/engine';
import { api } from '../api.js';
import { EntryRows } from './breakdown/BreakdownCharts.jsx';
import { Button } from './ui/Button.jsx';
import { Fold } from './motion/Fold.jsx';
import { Lines, Section } from './WealthRows.jsx';

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const nameOf = (key) => SHORT[Number(key.slice(5)) - 1];
const percent = (n) => (n === null ? '–' : `${n < 0 ? '−' : ''}${Math.abs(n)}%`);
const PARTS = [
  { id: 'needs', name: 'Needs', of: 'need', mark: PLAN_RULES.needsShare },
  { id: 'wants', name: 'Wants', of: 'want', mark: PLAN_RULES.wantsShare },
  { id: 'saved', name: 'Saved', mark: PLAN_RULES.savedShare }
];

/**
 * Needs, wants and savings of one month, each next to the month before and against the share it is
 * measured by. A tap on one shows the entries counted in it, by category.
 */
export function WealthMonths({ months, shownMonth, currencySymbol, money }) {
  const [open, setOpen] = useState(null);
  const [loaded, setLoaded] = useState({});
  const [failed, setFailed] = useState(false);
  const month = months.find((m) => m.key === shownMonth);
  // Read again once the page's figures changed
  const entries = loaded.months === months ? loaded.entries : undefined;
  const wanted = open && month && !entries && !failed;

  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    const { year, month: number } = month;
    api.getBreakdownEntries(year, number)
      .then((list) => live && setLoaded({ months, entries: list }))
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [wanted, month, months]);

  if (!month) return null;
  const compared = (id) => {
    const { before } = month;
    if (!before) return null;
    const when = before.isSameDays ? `by ${formatDisplayDate(before.end, false)}` : `in ${nameOf(before.key)}`;
    const diff = month[id] - before[id];
    return `${money(before[id])} ${when} (${diff === 0 ? 'same' : `${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}`})`;
  };

  return (
    <Section title="Needs, wants and saved" total={`${nameOf(month.key)} · ${money(month.income)} in`}>
      <ul className="acct-inset">
        {PARTS.map(({ id, name, of, mark }) => {
          const share = month[`${id}Share`];
          const isOff = share !== null && (id === 'saved' ? share < mark : share > mark);
          const isOpen = open === id;
          const isLoading = isOpen && wanted;
          return (
            <li key={id}>
              <button type="button" className="wealth-part" aria-expanded={isOpen} onClick={() => { setFailed(false); setOpen(isOpen ? null : id); }}>
                <span className="wealth-part-name">{name}</span>
                <span className="wealth-part-amount tabular-nums">{money(month[id])}</span>
                <span className={`wealth-part-share tabular-nums${isOff ? ' is-off' : ''}`}>{percent(share)}</span>
                <span className={`acct-row-chev${isOpen ? ' open' : ''}`} aria-hidden="true">›</span>
                <span className="wealth-track" role="img" aria-label={`${percent(share)}, aim ${id === 'saved' ? 'for at least' : 'for at most'} ${mark}%`}>
                  <span style={{ width: `${Math.max(0, Math.min(100, share ?? 0))}%` }} />
                  <i style={{ left: `${mark}%` }} />
                </span>
                <span className="wealth-part-note tabular-nums">
                  <span role={isLoading ? 'status' : undefined}>{isLoading ? 'Loading' : compared(id)}</span>
                  <span>{id === 'saved' ? `Aim over ${mark}%` : `Aim under ${mark}%`}</span>
                </span>
              </button>
              {/* It unfolds once there is something in it, so it opens at its full height */}
              <Fold open={isOpen && !isLoading}>
                <div className="wealth-inside">
                  {id === 'saved' && (
                    <Lines money={money} lines={[
                      { label: 'Income', amount: month.income },
                      { label: 'Needs', amount: -month.needs },
                      { label: 'Wants', amount: -month.wants },
                      { label: 'Saved', amount: month.saved, isTotal: true }
                    ]} />
                  )}
                  {failed && (
                    <div className="wealth-failed" role="alert">
                      <span>Could not load entries.</span>
                      <Button size="sm" onClick={() => setFailed(false)}>Retry</Button>
                    </div>
                  )}
                  {entries && <Groups entries={entries} parts={of ? [of] : ['income', 'invested']} currencySymbol={currencySymbol} money={money} />}
                </div>
              </Fold>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** The entries of some parts of a month by category, the largest first; a category opens to its entries. */
function Groups({ entries, parts, currencySymbol, money }) {
  const [open, setOpen] = useState(null);
  const groups = parts.flatMap((part) => {
    const own = entries.filter((t) => t.part === part);
    // What was put into investments is part of what was saved, not one more category
    const labelOf = (t) => (part === 'invested' ? 'Invested, part of saved' : part === 'income' ? `Income: ${t.category}` : t.category);
    return [...new Set(own.map(labelOf))].map((name) => {
      const list = own.filter((t) => labelOf(t) === name).reverse();
      return { name, part, list, amount: list.reduce((sum, t) => sum + (part === 'income' ? t.amount : -t.amount), 0) };
    }).sort((a, b) => b.amount - a.amount);
  });
  if (groups.length === 0) return parts.length === 1 && <p className="wealth-none">No entries</p>;
  return (
    <ul className="wealth-groups">
      {groups.map(({ name, list, amount }) => {
        const isOpen = open === name;
        return (
          <li key={name}>
            <button type="button" className="wealth-group" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : name)}>
              <span className="wealth-group-name">{name}<small>{`${list.length} ${list.length === 1 ? 'entry' : 'entries'}`}</small></span>
              <strong className="tabular-nums">{money(amount)}</strong>
              <span className={`acct-row-chev${isOpen ? ' open' : ''}`} aria-hidden="true">›</span>
            </button>
            <Fold open={isOpen}>
              <EntryRows entries={list} noteOf={(t) => formatDisplayDate(t.date, true)} currencySymbol={currencySymbol} />
            </Fold>
          </li>
        );
      })}
    </ul>
  );
}
