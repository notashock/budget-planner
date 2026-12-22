import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackLayer } from '../../hooks/useBackLayer.js';

const EXIT_MS = 180;

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The one sheet: a bottom sheet on phones (< 768px), a centred panel on wider
 * screens. The panel is frosted over a light scrim; the groups inside it are
 * solid so text stays readable.
 *
 * Top bar: pass `title` for Cancel on the left and a centred title. The main
 * action sits at the bottom of the form (`.sheet-actions`). `actionLabel` +
 * `onAction` add a right-hand button instead. Without a title the children
 * draw their own header.
 *
 * `children` may be a function `({ requestClose }) => …`; requestClose plays
 * the exit and then calls onClose (and an optional callback).
 */
export function Sheet({
  isOpen,
  onClose,
  children,
  title,
  actionLabel,
  onAction,
  actionDisabled = false,
  cancelLabel = 'Cancel',
  maxWidth = '460px',
  dataTestId,
  className = '',
  style = {}
}) {
  const [mounted, setMounted] = useState(isOpen);
  const [phase, setPhase] = useState(isOpen ? 'open' : 'closed');
  const closingRef = useRef(false);
  const exitTimerRef = useRef(null);
  const panelRef = useRef(null);
  const returnFocusRef = useRef(null);
  const titleId = useId();
  // Callers often clear their data in the same update that closes the sheet.
  // Keep the last open title and body so the exit does not play on an empty panel.
  const lastOpenRef = useRef({ children, title });
  if (isOpen) lastOpenRef.current = { children, title };
  const shown = lastOpenRef.current;

  const finishClose = useCallback((onDone) => {
    setMounted(false);
    setPhase('closed');
    closingRef.current = false;
    if (typeof onDone === 'function') onDone();
    onClose?.();
  }, [onClose]);

  const requestClose = useCallback((onDone) => {
    if (closingRef.current) return;
    closingRef.current = true;
    setPhase('closing');
    if (prefersReducedMotion()) finishClose(onDone);
    else exitTimerRef.current = setTimeout(() => finishClose(onDone), EXIT_MS);
  }, [finishClose]);

  // A sheet removed from the page mid-exit has nothing left to finish
  useEffect(() => () => clearTimeout(exitTimerRef.current), []);

  // Open: mount, then flip to "open" on the next frame so the CSS transition runs.
  useEffect(() => {
    if (isOpen) {
      closingRef.current = false;
      returnFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null;
      setMounted(true);
      setPhase('entering');
      const raf = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => setPhase('open'))
        : setTimeout(() => setPhase('open'), 0);
      return () => {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
        clearTimeout(raf);
      };
    }
    if (mounted && !closingRef.current) {
      closingRef.current = true;
      setPhase('closing');
      const t = setTimeout(() => {
        setMounted(false);
        setPhase('closed');
        closingRef.current = false;
      }, prefersReducedMotion() ? 0 : EXIT_MS);
      return () => clearTimeout(t);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Back closes the sheet
  useBackLayer(mounted && phase !== 'closing', () => requestClose());

  // Escape closes; focus moves into the sheet and back to where it was afterwards.
  useEffect(() => {
    if (!mounted) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        requestClose();
      }
    };
    document.addEventListener('keydown', onKey);
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey);
      const back = returnFocusRef.current;
      if (back && typeof back.focus === 'function' && document.contains(back)) back.focus({ preventScroll: true });
    };
  }, [mounted, requestClose]);

  if (!mounted) return null;

  const body = typeof shown.children === 'function' ? shown.children({ requestClose }) : shown.children;

  const sheet = (
    <div
      className="ui-sheet-backdrop modal-overlay"
      data-state={phase}
      onClick={() => requestClose()}
      data-testid={dataTestId}
    >
      <div
        ref={panelRef}
        className={`ui-sheet ui-sheet-glass modal-content ${className}`.trim()}
        data-state={phase}
        role="dialog"
        aria-modal="true"
        aria-labelledby={shown.title ? titleId : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth, width: '100%', ...style }}
      >
        {shown.title && (
          <div className="ui-sheet-bar">
            <button type="button" className="ui-sheet-bar-btn" onClick={() => requestClose()}>
              {cancelLabel}
            </button>
            <h2 id={titleId} className="ui-sheet-title">{shown.title}</h2>
            {actionLabel ? (
              <button
                type="button"
                className="ui-sheet-bar-btn ui-sheet-bar-action"
                onClick={onAction}
                disabled={actionDisabled}
              >
                {actionLabel}
              </button>
            ) : <span className="ui-sheet-bar-spacer" aria-hidden="true" />}
          </div>
        )}
        {body}
      </div>
    </div>
  );

  // Rendered on <body> so no screen's stacking context can trap it under the header or dock.
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body);
}
