import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';

// The first rows fill a phone screen a few times over, so a tab opens at once
const FIRST = 30;
const STEP = 100;
// While scrolling: few enough to be drawn without holding up the scroll
const SCROLL_STEP = 30;

/**
 * Draws a long list in steps, 30 rows at a time: the next step is added well before the end comes into view,
 * or 100 with the button. Drawing 1,500 rows at once took over a second.
 *
 * Returns [the rows to draw, what goes under the list, how far it has grown]. The last is for
 * MotionList's `still`: rows added by scrolling are no edit, and need no measuring. Growing under a new
 * resetKey (tab, filter, sort) starts from the first step; reloaded data keeps the place.
 * @param {Array} list
 * @param {string} resetKey
 */
export function useGrowingList(list, resetKey) {
  const [shown, setShown] = useState({ key: resetKey, count: FIRST });
  const count = shown.key === resetKey ? shown.count : FIRST;
  const endRef = useRef(null);
  const more = list.length > count;

  const grow = (by) => setShown({ key: resetKey, count: count + by });

  useEffect(() => {
    if (!more || !endRef.current || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      // Drawn in the background, so the scroll goes on meanwhile
      if (entries.some((e) => e.isIntersecting)) startTransition(() => grow(SCROLL_STEP));
    }, { rootMargin: '2400px' });
    observer.observe(endRef.current);
    return () => observer.disconnect();
  }, [more, count, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const end = more ? (
    <div ref={endRef} className="list-more">
      <button type="button" className="btn-subtle" onClick={() => grow(STEP)}>Show more ({list.length - count} left)</button>
    </div>
  ) : null;
  return [more ? list.slice(0, count) : list, end, count];
}

/**
 * A growing list that draws only the rows a step adds: the ones already there
 * stay the same elements until the screen around it changes.
 * @param {(rows: Array, draw: (item: object) => React.ReactNode, grownTo: number) => React.ReactNode} children
 */
export function GrowingList({ list, resetKey, renderRow, after = null, children }) {
  const [rows, end, grownTo] = useGrowingList(list, resetKey);
  const drawn = useMemo(() => new Map(), [renderRow]); // eslint-disable-line react-hooks/exhaustive-deps
  const draw = (item) => {
    if (!drawn.has(item)) drawn.set(item, renderRow(item));
    return drawn.get(item);
  };
  return (
    <>
      {rows.length > 0 && children(rows, draw, grownTo)}
      {end || after}
    </>
  );
}
