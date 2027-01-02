import { flushSync } from 'react-dom';
import { SPRINGS, isStill, springAt } from '../components/motion/springs.js';

/**
 * The liquid shapes, the same as Android's widgets/liquid.dart.
 *
 * How much of its width the coming screen has covered at `d` (0 at the bottom,
 * 1 at the top) once `t` (0 to 1) of the switch is done. It pours in from the
 * dock: the bottom leads and the top follows, in one smooth wave.
 */
export function liquidReach(t, d) {
  const lag = 0.5;
  const late = (lag * (1 - Math.cos(Math.PI * d))) / 2;
  return Math.min(1, Math.max(0, t * (1 + lag) - late));
}

/** The part of the coming screen the wave has reached. dir: 1 from the right, -1 from the left. */
export function waveClip(t, dir, steps = 20) {
  const side = dir > 0 ? 100 : 0;
  const edge = Array.from({ length: steps + 1 }, (_, i) => {
    const reach = 100 * liquidReach(t, 1 - i / steps);
    return `${(dir > 0 ? 100 - reach : reach).toFixed(2)}% ${((100 * i) / steps).toFixed(2)}%`;
  });
  return `polygon(${[...edge, `${side}% 100%`, `${side}% 0%`].join(', ')})`;
}

/**
 * One drop between two places, as an SVG path. Together (head === tail) it is a
 * rounded rectangle; apart, the end left behind shrinks, and the middle draws
 * thin, until the rest of it has flowed over.
 */
export function dropPath({ head, tail, width, height, radius = 16 }) {
  const pull = Math.min(1, Math.abs(head - tail) / width);
  const left = Math.min(head, tail);
  const right = Math.max(head, tail) + width;
  const half = height / 2;
  const headHalf = half * (1 - 0.12 * pull);
  const tailHalf = half * (1 - 0.45 * pull);
  const [a, b] = head >= tail ? [tailHalf, headHalf] : [headHalf, tailHalf];
  const neck = half * (1 - 0.72 * pull);
  const ra = Math.min(radius, a);
  const rb = Math.min(radius, b);
  const x1 = left + ra;
  const x2 = right - rb;
  const third = (x2 - x1) / 3;
  const at = (...xy) => xy.map((n) => n.toFixed(2)).join(' ');
  return [
    `M${at(x1, half - a)}`,
    `C${at(x1 + third, half - neck, x2 - third, half - neck, x2, half - b)}`,
    `Q${at(right, half - b, right, half - b + rb)}`,
    `L${at(right, half + b - rb)}`,
    `Q${at(right, half + b, x2, half + b)}`,
    `C${at(x2 - third, half + neck, x1 + third, half + neck, x1, half + a)}`,
    `Q${at(left, half + a, left, half + a - ra)}`,
    `L${at(left, half - a + ra)}`,
    `Q${at(left, half - a, x1, half - a)}`,
    'Z'
  ].join('');
}

const POUR_MS = 380;
const FRAMES = 20;
let running = null;

/**
 * Shows another screen: `update` renders it, and on a phone it pours in over the
 * old one behind the wave (styles/motion.css). A wide window, an older browser
 * or reduced motion keeps the short slide, or none.
 */
export function pourScreen(dir, update) {
  const root = document.documentElement;
  if (!dir || !document.startViewTransition || isStill() || !window.matchMedia('(max-width: 767px)').matches) {
    delete root.dataset.pour;
    update();
    return;
  }
  root.dataset.pour = 'on';
  const pour = document.startViewTransition(() => flushSync(update));
  running = pour;
  pour.ready.then(() => {
    // The wave brings the cards in; their own fade would leave it empty
    document.getAnimations().filter((a) => a.animationName === 'motion-fade-up').forEach((a) => a.finish());
    const at = Array.from({ length: FRAMES + 1 }, (_, i) =>
      (i === FRAMES ? 1 : Math.min(1, springAt(SPRINGS.spatial, ((i / FRAMES) * SPRINGS.spatial.ms) / 1000))));
    const options = { duration: POUR_MS, fill: 'both' };
    root.animate(at.map((t) => ({ clipPath: waveClip(t, dir), transform: 'none' })), { ...options, pseudoElement: '::view-transition-new(root)' });
    // The old one dims a little, so the wave's edge can be seen
    root.animate(at.map((t) => ({ transform: `translateX(${(-24 * dir * t).toFixed(2)}px)`, filter: `brightness(${(1 - 0.08 * t).toFixed(3)})` })), { ...options, pseudoElement: '::view-transition-old(root)' });
  }).catch(() => {}); // the next switch started first
  pour.finished.catch(() => {}).then(() => {
    // Not removed: the screen's own slide-in would start now
    if (running === pour) root.dataset.pour = 'done';
  });
}
