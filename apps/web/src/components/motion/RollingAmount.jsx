import React, { useEffect, useRef, useState } from 'react';
import { isStill, springAt } from './springs.js';

const MS = 550;
const COUNT = { stiffness: 200, ratio: 0.99 }; // never past the amount

/** An amount that counts to its new value when it changes. The first value is simply there. */
export function RollingAmount({ value, format }) {
  const [shown, setShown] = useState(value);
  const at = useRef(value);

  useEffect(() => {
    if (at.current === value) return undefined;
    if (isStill() || document.hidden) {
      at.current = value;
      setShown(value);
      return undefined;
    }
    const from = at.current;
    const start = performance.now();
    let frame = 0;
    const tick = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / MS));
      at.current = t === 1 ? value : Math.round(from + (value - from) * springAt(COUNT, (t * MS) / 1000));
      setShown(at.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  // Without motion the new value is there at once, not after an effect
  return <>{format(isStill() ? value : shown)}</>;
}
