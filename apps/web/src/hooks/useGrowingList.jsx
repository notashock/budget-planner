import React, { useEffect, useRef, useState } from 'react';

// The first rows fill a phone screen a few times over, so a tab opens at once
const FIRST = 30;
const STEP = 100;

/**
 * Draws a long list in steps, 30 rows and then 100 at a time: the next step is added when the end comes near,
 * or with the button. Drawing 1,500 rows at once took over a second.
 *
 * Returns [the rows to draw, what goes under the list]. Growing under a new
 * resetKey (tab, filter, sort) starts from the first step; reloaded data keeps the place.
 * @param {Array} list
 * @param {string} resetKey
 */
export function useGrowingList(list, resetKey) {
  const [shown, setShown] = useState({ key: resetKey, count: FIRST });
  const count = shown.key === resetKey ? shown.count : FIRST;
  const endRef = useRef(null);
  const more = list.length > count;

  const grow = () => setShown({ key: resetKey, count: count + STEP });

  useEffect(() => {
    if (!more || !endRef.current || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) grow();
    }, { rootMargin: '800px' });
    observer.observe(endRef.current);
    return () => observer.disconnect();
  }, [more, count, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const end = more ? (
    <div ref={endRef} className="list-more">
      <button type="button" className="btn-subtle" onClick={grow}>Show more ({list.length - count} left)</button>
    </div>
  ) : null;
  return [more ? list.slice(0, count) : list, end];
}
