import React, { useLayoutEffect, useRef } from 'react';

/** The raised part of a segmented control: slides to the selected tab. Goes first inside the bar. */
export function SlidingThumb() {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const thumb = ref.current;
    const bar = thumb.parentNode;
    const place = () => {
      const tab = bar.querySelector('[aria-selected="true"]');
      if (!tab) return;
      thumb.style.width = `${tab.offsetWidth}px`;
      thumb.style.transform = `translateX(${tab.offsetLeft}px)`;
    };
    place();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const sizes = new ResizeObserver(place);
    [...bar.children].forEach((c) => c !== thumb && sizes.observe(c));
    return () => sizes.disconnect();
  }); // every render: the selected tab, or a count on it, may have changed

  return <span ref={ref} className="seg-thumb" aria-hidden="true" />;
}
