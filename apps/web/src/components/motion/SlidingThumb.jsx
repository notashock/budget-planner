import React, { useLayoutEffect, useRef } from 'react';

/**
 * The mark behind the selected tab. It stretches towards the tab you tap: the
 * edge in front leads and the one behind catches up. Goes first inside the bar.
 */
export function SlidingThumb() {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const thumb = ref.current;
    const bar = thumb.parentNode;
    const place = () => {
      const tab = bar.querySelector('[aria-selected="true"]');
      if (!tab) return;
      const left = tab.offsetLeft;
      const was = parseFloat(thumb.style.left);
      if (left !== was) thumb.dataset.to = left < was ? 'left' : 'right';
      thumb.style.left = `${left}px`;
      thumb.style.right = `${bar.clientWidth - left - tab.offsetWidth}px`;
    };
    place();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const sizes = new ResizeObserver(place);
    [...bar.children].forEach((c) => c !== thumb && sizes.observe(c));
    return () => sizes.disconnect();
  }); // every render: the selected tab, or a count on it, may have changed

  return <span ref={ref} className="seg-thumb" aria-hidden="true" />;
}
