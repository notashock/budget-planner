import { useEffect, useRef } from 'react';
import { SPRINGS, animateSpring, isStill } from './springs.js';

const SLOP = 10; // px before a touch is either a swipe or a scroll
const FAR = 0.25; // of the width: letting go past this switches
const FLING = 0.5; // px per ms, which switches at any distance
const AWAY = 0.6; // of the width: how far a page goes before it is gone

/** Something under the finger that scrolls sideways itself, or that is not part of the page. */
function ownsSwipe(target, root) {
  for (let el = target; el && el !== root; el = el.parentElement) {
    if (el.matches?.('input, textarea, select, [role="dialog"], [data-no-swipe]')) return true;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/**
 * A sideways swipe over `rootRef` goes to the next page (right to left) or the one before. The
 * [data-swipe] parts of it follow the finger, leave on that side and come in from the other.
 * `go(step)` switches; `canGo(step)` is false at either end, where they only give a little.
 */
export function useSwipeSwitch(rootRef, { go, canGo }) {
  const latest = useRef();
  latest.current = { go, canGo };

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let from = null; // { x, y, t, dx, isSwipe }
    let isBusy = false;
    let isGone = false;

    const parts = () => [...root.querySelectorAll('[data-swipe]')];
    const at = (x) => ({ transform: `translateX(${x}px)`, opacity: Math.max(0, 1 - Math.abs(x) / (root.clientWidth * AWAY)) });
    const clear = () => parts().forEach((el) => { el.style.transform = ''; el.style.opacity = ''; });
    const move = (a, b, spring) => Promise.all(parts().map((el) => animateSpring(el, [at(a), at(b)], spring, { fill: 'forwards' })).map((m) => m.finished.catch(() => {}).then(() => m)));
    const drop = (motions) => motions.forEach((m) => m.cancel());

    const start = (e) => {
      from = null;
      if (isBusy || e.touches.length !== 1 || ownsSwipe(e.target, root)) return;
      const { clientX: x, clientY: y } = e.touches[0];
      from = { x, y, t: e.timeStamp, dx: 0, isSwipe: false };
    };

    const drag = (e) => {
      if (!from) return;
      const { clientX, clientY } = e.touches[0];
      const dx = clientX - from.x;
      if (!from.isSwipe) {
        const dy = clientY - from.y;
        if (Math.hypot(dx, dy) < SLOP) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.5 || !e.cancelable) {
          from = null;
          return;
        }
        from.isSwipe = true;
      }
      e.preventDefault();
      from.dx = latest.current.canGo(dx < 0 ? 1 : -1) ? dx : dx * 0.2;
      if (isStill()) return;
      parts().forEach((el) => Object.assign(el.style, at(from.dx)));
    };

    const end = async (e) => {
      const swipe = from;
      from = null;
      if (!swipe?.isSwipe) return;
      const { dx } = swipe;
      const step = dx < 0 ? 1 : -1;
      const isFar = Math.abs(dx) > root.clientWidth * FAR || Math.abs(dx) / Math.max(1, e.timeStamp - swipe.t) > FLING;
      const switches = e.type === 'touchend' && isFar && latest.current.canGo(step);
      if (isStill()) {
        if (switches) latest.current.go(step);
        return;
      }
      isBusy = true;
      const away = root.clientWidth * AWAY * step;
      let motions = [];
      if (switches) {
        motions = await move(dx, -away, { ...SPRINGS.spatialFast, ms: 160 });
        if (!isGone) latest.current.go(step);
        // The next page is drawn before it comes in
        await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
      }
      if (!isGone) {
        const settled = move(switches ? away : dx, 0);
        drop(motions);
        clear();
        drop(await settled);
      }
      isBusy = false;
    };

    root.addEventListener('touchstart', start, { passive: true });
    root.addEventListener('touchmove', drag, { passive: false });
    root.addEventListener('touchend', end);
    root.addEventListener('touchcancel', end);
    return () => {
      isGone = true;
      root.removeEventListener('touchstart', start);
      root.removeEventListener('touchmove', drag);
      root.removeEventListener('touchend', end);
      root.removeEventListener('touchcancel', end);
    };
  }, [rootRef]);
}
