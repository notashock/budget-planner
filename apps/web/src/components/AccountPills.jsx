import React, { useEffect, useRef } from 'react';
import { AlertTriangleIcon } from './Icons.jsx';
import { createPillSprings } from './pillSprings.js';

const DRAG_SLOP = 10;

/**
 * Plan's account filter: one pill per account, moving on springs (pillSprings.js).
 * Each pill: { id, label, amount, Icon, breached, headroom, title }.
 */
export function AccountPills({ pills, selectedId, onSelect }) {
  const trackRef = useRef(null);
  const springsRef = useRef(null);
  const downAt = useRef(null);

  useEffect(() => {
    springsRef.current = createPillSprings(trackRef.current);
    return () => springsRef.current.stop();
  }, []);

  // Slide the chosen pill towards the middle of the strip, without moving the page
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const track = trackRef.current;
    const pill = track.querySelector('.account-filter-pill.active');
    if (!pill || !track.scrollTo) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({
      left: track.scrollLeft + pill.getBoundingClientRect().left - track.getBoundingClientRect().left
        - (track.clientWidth - pill.offsetWidth) / 2,
      behavior: still ? 'auto' : 'smooth'
    });
  }, [selectedId]);

  const letGo = () => {
    downAt.current = null;
    springsRef.current?.release();
  };

  return (
    <div
      className="account-filter-track"
      ref={trackRef}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onPointerLeave={letGo}
      onPointerMove={(e) => {
        const from = downAt.current;
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_SLOP) letGo();
      }}
    >
      {pills.map(({ id, label, amount, Icon, breached, headroom, title }) => {
        const selected = selectedId === id;
        return (
          <button
            key={id}
            type="button"
            className={`filter-pill account-filter-pill ${selected ? 'active' : ''} ${breached ? 'breached' : ''}`}
            title={title}
            onPointerDown={(e) => {
              if (e.button > 0) return;
              downAt.current = { x: e.clientX, y: e.clientY };
              springsRef.current?.press(e.currentTarget);
            }}
            onClick={(e) => {
              springsRef.current?.tap(e.currentTarget);
              onSelect(id);
            }}
          >
            <span className="account-pill-bg" aria-hidden="true">
              {headroom && (
                <span
                  className={`pill-headroom headroom-${headroom.status}`}
                  style={{ width: `${Math.max(6, headroom.ratio * 100)}%` }}
                />
              )}
            </span>
            <span className="account-pill-body">
              {Icon && <Icon size={12} />}
              <span>{label}</span>
              {amount != null && <span className="account-pill-amount tabular-nums">{amount}</span>}
              {breached && <AlertTriangleIcon size={10} color={selected ? 'currentColor' : 'var(--bad)'} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default AccountPills;
