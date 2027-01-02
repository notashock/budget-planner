import { useRef, useState } from 'react';
import { haptics } from '../utils/haptics.js';

const SLOP = 10; // px before a press turns into a swipe
const ENOUGH = 0.15; // of a slot, to leave the tab it started on

/**
 * A swipe along the dock takes the drop with it and opens the tab it is let go
 * on, as on Android. Returns { drag, handlers }: drag is where the drop is, in
 * slots, or null while nobody swipes.
 */
export function useDockSwipe(slot, slots, onOpen) {
  const [drag, setDrag] = useState(null);
  const swipe = useRef(null);
  const swiped = useRef(false);

  const end = (open) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || s.at === null) return;
    setDrag(null);
    if (!open) return;
    const moved = s.at - slot;
    let to = Math.round(s.at);
    if (to === slot && Math.abs(moved) > ENOUGH) {
      to += Math.sign(moved);
      haptics.select();
    }
    if (to !== slot) onOpen(to);
  };

  const handlers = {
    onPointerDown: (e) => {
      swiped.current = false;
      if (e.button !== 0 || !e.isPrimary || slot < 0) return;
      swipe.current = { from: e.clientX, at: null, width: (e.currentTarget.clientWidth - 12) / slots };
    },
    onPointerMove: (e) => {
      const s = swipe.current;
      if (!s || !e.isPrimary || !(s.width > 0)) return;
      const moved = e.clientX - s.from;
      if (s.at === null) {
        if (Math.abs(moved) < SLOP) return;
        s.from += Math.sign(moved) * SLOP;
        s.at = slot;
        swiped.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      const at = Math.min(slots - 1, Math.max(0, slot + (e.clientX - s.from) / s.width));
      if (Math.round(at) !== Math.round(s.at)) haptics.select();
      s.at = at;
      setDrag(at);
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    // The click that follows a swipe is not a press on a tab
    onClickCapture: (e) => {
      if (!swiped.current || e.detail === 0) return;
      swiped.current = false;
      e.stopPropagation();
      e.preventDefault();
    }
  };
  return { drag, handlers };
}
