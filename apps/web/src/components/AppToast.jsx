import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { XIcon } from './Icons.jsx';
import { haptics } from '../utils/haptics.js';
import { isStill } from './motion/springs.js';

const LEAVE_MS = 220;

/**
 * Short confirmation after saving, with an optional Undo and Details. Disappears after
 * `duration` ms; hovering or focusing it keeps it open.
 *
 * toast: { id, message, onUndo?, undoLabel?, onDetails?, failed? } | null
 * It is felt too, on a phone: one tap when it says something is done, two when it `failed`.
 */
export function AppToast({ toast: current, onDismiss, duration = 5000 }) {
  const [paused, setPaused] = useState(false);
  const [undoing, setUndoing] = useState(false);

  // The last message stays drawn while it slides away
  const [leaving, setLeaving] = useState(null);
  const [previous, setPrevious] = useState(current);
  if (previous !== current) {
    setPrevious(current);
    setLeaving(current || isStill() ? null : previous);
  }
  const toast = current || leaving;

  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(() => setLeaving(null), LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  useEffect(() => {
    setUndoing(false);
    if (current) haptics[current.failed ? 'reject' : 'confirm']();
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!current || paused) return undefined;
    const t = setTimeout(() => onDismiss?.(), duration);
    return () => clearTimeout(t);
  }, [current, paused, duration, onDismiss]);

  if (!toast || typeof document === 'undefined') return null;

  const handleUndo = async () => {
    if (!toast.onUndo || undoing) return;
    setUndoing(true);
    try {
      await toast.onUndo();
    } finally {
      onDismiss?.();
    }
  };

  return createPortal(
    <div
      key={toast.id}
      className={`app-toast${leaving ? ' is-leaving' : ''}`}
      role="status"
      aria-live="polite"
      data-testid="app-toast"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="app-toast-message">{toast.message}</span>
      {toast.onUndo && (
        <button type="button" className="app-toast-action" onClick={handleUndo} disabled={undoing}>
          {undoing ? 'Undoing…' : (toast.undoLabel || 'Undo')}
        </button>
      )}
      {toast.onDetails && !undoing && (
        <button type="button" className="app-toast-action" onClick={() => { onDismiss?.(); toast.onDetails(); }}>
          Details
        </button>
      )}
      <button type="button" className="app-toast-close" onClick={() => onDismiss?.()} aria-label="Dismiss">
        <XIcon size={12} />
      </button>
    </div>,
    document.body
  );
}
