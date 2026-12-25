import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SPRINGS, isStill } from './springs.js';

/**
 * Unfolds its children in place and folds them away again. They are only
 * mounted while some of them shows. `reveal` scrolls the opened part into view.
 */
export function Fold({ open, reveal = false, className = '', id, children }) {
  const [mounted, setMounted] = useState(open);
  const [grown, setGrown] = useState(open);
  const ref = useRef(null);
  // What was in it stays drawn while it closes
  const last = useRef(children);
  if (open) last.current = children;

  if (open && !mounted) setMounted(true);

  useLayoutEffect(() => {
    if (!mounted) return;
    if (open) ref.current?.getBoundingClientRect(); // laid out closed first, so there is something to grow from
    setGrown(open);
  }, [open, mounted]);

  useEffect(() => {
    if (!mounted) return undefined;
    const done = () => {
      if (!open) setMounted(false);
      else if (reveal) ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    };
    if (isStill()) {
      done();
      return undefined;
    }
    const t = setTimeout(done, SPRINGS.spatial.ms);
    return () => clearTimeout(t);
  }, [open, mounted, reveal]);

  if (!mounted || (!open && isStill())) return null;
  return (
    <div ref={ref} id={id} className={`fold${grown ? ' is-open' : ''}${className ? ` ${className}` : ''}`} aria-hidden={!open || undefined} inert={open ? undefined : ''}>
      <div>{last.current}</div>
    </div>
  );
}
