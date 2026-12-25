/**
 * The app's springs, the same as Android's widgets/springs.dart: damped just
 * short of critical, so things set off softly, slow into place and do not
 * bounce. CSS has no springs, so each is written out as a linear() easing: motion.css holds them as --spring
 * and --spring-fast (a test keeps the two in step).
 */
export const SPRINGS = {
  // Cards, folds and rows
  spatial: { stiffness: 300, ratio: 0.9, ms: 450 },
  // Small things under the finger
  spatialFast: { stiffness: 700, ratio: 0.9, ms: 300 }
};

/** How far an under-damped spring from 0 to 1 has come after t seconds. */
export function springAt({ stiffness, ratio }, t) {
  const w0 = Math.sqrt(stiffness);
  const wd = w0 * Math.sqrt(1 - ratio * ratio);
  return 1 - Math.exp(-ratio * w0 * t) * (Math.cos(wd * t) + ((ratio * w0) / wd) * Math.sin(wd * t));
}

export function springEasing(spring, points = 24) {
  const at = Array.from({ length: points + 1 }, (_, i) => Number(springAt(spring, (i / points) * (spring.ms / 1000)).toFixed(3)));
  at[points] = 1;
  return `linear(${at.join(', ')})`;
}

/** No motion: the user asked for less of it, or there is nothing to animate with (tests). */
export function isStill() {
  return typeof Element === 'undefined'
    || typeof Element.prototype.animate !== 'function'
    || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** element.animate on a spring; an older browser without linear() eases out instead. */
export function animateSpring(el, frames, spring = SPRINGS.spatial, options = {}) {
  try {
    return el.animate(frames, { duration: spring.ms, easing: springEasing(spring), ...options });
  } catch {
    return el.animate(frames, { duration: 220, easing: 'ease-out', ...options });
  }
}
