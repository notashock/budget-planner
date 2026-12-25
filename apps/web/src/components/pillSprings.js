/**
 * Springs for Plan's account pills, the same as Android's account_pills.dart:
 * the pressed pill swells into its neighbours, which give way, and letting go
 * eases them back. A new target keeps the current speed, which a CSS
 * transition cannot do.
 *
 * Each pill gets --edge-l, --edge-r (px its edges have moved) and --press.
 */
const STIFFNESS = 500;
const DAMPING = 2 * 0.9 * Math.sqrt(STIFFNESS); // just short of critical: no bounce
const TAP_KICK = 10; // so a tap too short to swell the pill still gives a little
const GROW = 7;
const STEP = 1 / 240;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** One step of a unit-mass spring (semi-implicit Euler). */
export function stepSpring(s, dt = STEP) {
  s.v += (STIFFNESS * (s.target - s.x) - DAMPING * s.v) * dt;
  s.x += s.v * dt;
}

/** Springs for the pills inside `track`. Returns { press, release, tap, stop }. */
export function createPillSprings(track) {
  const springs = new Map(); // pill element -> { x, v, target }
  let frame = 0;
  let last = 0;
  let pressed = null;

  const springOf = (pill) => {
    if (!springs.has(pill)) springs.set(pill, { x: 0, v: 0, target: 0 });
    return springs.get(pill);
  };

  const paint = () => {
    const pills = [...track.children];
    const x = pills.map((p) => springs.get(p)?.x ?? 0);
    pills.forEach((pill, i) => {
      // The strip's outer ends stay put
      const l = i === 0 ? 0 : (x[i - 1] - x[i]) * GROW;
      const r = i === pills.length - 1 ? 0 : (x[i] - x[i + 1]) * GROW;
      if (!l && !r && !x[i]) {
        ['--edge-l', '--edge-r', '--press'].forEach((n) => pill.style.removeProperty(n));
        return;
      }
      pill.style.setProperty('--edge-l', `${l.toFixed(2)}px`);
      pill.style.setProperty('--edge-r', `${r.toFixed(2)}px`);
      pill.style.setProperty('--press', Math.min(1.2, Math.max(0, x[i])).toFixed(3));
    });
  };

  const tick = (now) => {
    // At most 1/30 s a frame, so a stalled tab does not jump
    const steps = Math.max(1, Math.round(Math.min(1 / 30, (now - last) / 1000) / STEP));
    last = now;
    springs.forEach((s, pill) => {
      for (let i = 0; i < steps; i += 1) stepSpring(s);
      if (Math.abs(s.x - s.target) < 0.002 && Math.abs(s.v) < 0.05) {
        s.x = s.target;
        s.v = 0;
        if (s.target === 0) springs.delete(pill);
      }
    });
    paint();
    const moving = [...springs.values()].some((s) => s.x !== s.target || s.v !== 0);
    frame = moving ? requestAnimationFrame(tick) : 0;
  };

  const start = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };

  const release = () => {
    if (!pressed) return;
    springOf(pressed).target = 0;
    pressed = null;
    start();
  };

  return {
    press(pill) {
      release();
      if (reducedMotion()) return;
      pressed = pill;
      springOf(pill).target = 1;
      start();
    },
    release,
    tap(pill) {
      if (reducedMotion()) return;
      const s = springOf(pill);
      s.target = 0;
      s.v += TAP_KICK;
      start();
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      springs.clear();
    }
  };
}
