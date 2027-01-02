import React, { useEffect, useRef } from 'react';
import { dropPath } from '../utils/liquid.js';
import { isStill } from './motion/springs.js';

/** The two ends of the drop: the back one is slower, so it stretches on the way (as Android's dock). */
const HEAD = 300;
const TAIL = 160;
const RATIO = 0.9;
const STEP = 1 / 240;

function step(end, stiffness, target) {
  end.v += (stiffness * (target - end.x) - 2 * RATIO * Math.sqrt(stiffness) * end.v) * STEP;
  end.x += end.v * STEP;
}

/** The dock's selection: a drop that flows to `slot` (0 is the first tab) out of `slots`. */
export function LiquidDrop({ slot, slots, hidden = false }) {
  const svgRef = useRef(null);
  const motion = useRef(null);
  if (!motion.current) motion.current = { head: { x: slot, v: 0 }, tail: { x: slot, v: 0 }, target: slot, frame: 0, last: 0 };

  const draw = () => {
    const svg = svgRef.current;
    const width = (svg?.clientWidth || 0) / slots;
    if (!width) return;
    const { head, tail } = motion.current;
    svg.firstChild.setAttribute('d', dropPath({
      head: head.x * width + 4,
      tail: tail.x * width + 4,
      width: width - 8,
      height: svg.clientHeight
    }));
  };

  useEffect(() => {
    draw();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const sized = new ResizeObserver(draw);
    sized.observe(svgRef.current);
    return () => sized.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots]);

  useEffect(() => {
    const m = motion.current;
    m.target = slot;
    if (isStill()) {
      m.head = { x: slot, v: 0 };
      m.tail = { x: slot, v: 0 };
      draw();
      return;
    }
    if (m.frame) return;
    const tick = (now) => {
      // At most 1/30 s a frame, so a stalled page does not jump
      const steps = Math.max(1, Math.round(Math.min(1 / 30, (now - m.last) / 1000) / STEP));
      m.last = now;
      for (let i = 0; i < steps; i += 1) {
        step(m.head, HEAD, m.target);
        step(m.tail, TAIL, m.target);
      }
      const resting = [m.head, m.tail].every((e) => Math.abs(e.x - m.target) < 0.002 && Math.abs(e.v) < 0.02);
      if (resting) {
        m.head = { x: m.target, v: 0 };
        m.tail = { x: m.target, v: 0 };
      }
      draw();
      m.frame = resting ? 0 : requestAnimationFrame(tick);
    };
    m.last = performance.now();
    m.frame = requestAnimationFrame(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  useEffect(() => () => {
    cancelAnimationFrame(motion.current.frame);
    motion.current.frame = 0;
  }, []);

  return (
    <svg ref={svgRef} className="dock-indicator" aria-hidden="true" style={{ opacity: hidden ? 0 : 1 }}>
      <path />
    </svg>
  );
}
