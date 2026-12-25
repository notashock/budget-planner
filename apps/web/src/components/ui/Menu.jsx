import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackLayer } from '../../hooks/useBackLayer.js';
import { CheckIcon, ChevronDownIcon, MonitorIcon } from '../Icons.jsx';
import { placeMenu, visibleArea } from './menuPlacement.js';

const stop = (e) => e.stopPropagation();
const ROWS = '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="option"]:not(:disabled)';

/**
 * The one floating panel behind every dropdown (menus, selects, the calendar).
 * Look and motion live in styles/components/menu.css; the place in menuPlacement.js.
 *
 * It is drawn on <body>, so no sheet, card or sidebar can cut it off. A press
 * outside closes it and does nothing else; Escape and Back close it before
 * whatever is behind it. It stays on the page until its closing animation ends.
 *
 * `matchWidth` makes it at least as wide as its trigger (form fields).
 * `initialFocusRef` takes the focus on opening (a search box).
 */
export function MenuPanel({
  open,
  onClose,
  anchorRef,
  align = 'start',
  matchWidth = false,
  maxHeight = undefined,
  initialFocusRef = null,
  className = '',
  children,
  ...panelProps
}) {
  const panelRef = useRef(null);
  const sideRef = useRef(undefined);
  const [mounted, setMounted] = useState(open);
  const [placed, setPlaced] = useState(null);
  if (open && !mounted) setMounted(true);

  // The rows shown while it closes are the ones that were there when it was open
  const lastOpen = useRef(children);
  if (open) lastOpen.current = children;

  const closeRef = useRef(null);
  closeRef.current = onClose;

  useBackLayer(open, () => closeRef.current());

  useLayoutEffect(() => {
    if (!open) return undefined;
    sideRef.current = undefined;
    const place = () => {
      const panel = panelRef.current;
      const trigger = anchorRef.current;
      if (!panel || !trigger) return;
      const anchor = trigger.getBoundingClientRect();
      if (matchWidth) panel.style.minWidth = `${anchor.width}px`;
      const next = placeMenu({
        anchor,
        width: panel.offsetWidth,
        height: panel.scrollHeight,
        view: visibleArea(),
        align,
        side: sideRef.current,
        maxHeight
      });
      sideRef.current = next.side;
      setPlaced({ ...next.style, ...(matchWidth ? { minWidth: anchor.width } : {}) });
    };
    place();

    const onScroll = (e) => { if (!panelRef.current?.contains(e.target)) place(); };
    const onResize = () => { sideRef.current = undefined; place(); };
    const viewport = window.visualViewport;
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    viewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      viewport?.removeEventListener('resize', onResize);
    };
  }, [open, align, matchWidth, anchorRef]);

  // Closing: the focus goes back to the trigger first, so a sheet opened by the
  // pick can return it there; then the closing animation plays out, if there is one.
  useLayoutEffect(() => {
    if (open || !mounted) return undefined;
    if (panelRef.current?.contains(document.activeElement)) anchorRef.current?.focus({ preventScroll: true });
    let current = true;
    const done = () => {
      if (!current) return;
      setMounted(false);
      setPlaced(null);
    };
    const running = panelRef.current?.getAnimations?.() || [];
    if (running.length === 0) done();
    else Promise.allSettled(running.map((a) => a.finished)).then(done);
    return () => { current = false; };
  }, [open, mounted, anchorRef]);

  useEffect(() => {
    if (!open) return undefined;
    (initialFocusRef?.current || panelRef.current)?.focus({ preventScroll: true });

    const onPress = (e) => {
      const inside = panelRef.current?.contains(e.target) || anchorRef.current?.contains(e.target);
      if (!inside) closeRef.current();
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // Only the menu closes, not the sheet behind it
      e.preventDefault();
      e.stopImmediatePropagation();
      closeRef.current();
    };
    document.addEventListener('mousedown', onPress);
    document.addEventListener('touchstart', onPress);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onPress);
      document.removeEventListener('touchstart', onPress);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchorRef, initialFocusRef]);

  const onKeyDown = (e) => {
    e.stopPropagation();
    if (e.key === 'Tab') {
      if (panelProps.role === 'dialog') return;
      anchorRef.current?.focus({ preventScroll: true }); // Tab goes on from the trigger
      closeRef.current();
      return;
    }
    const typing = e.target.tagName === 'INPUT';
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) && (typing || !['Home', 'End'].includes(e.key))) return;
    const rows = [...panelRef.current.querySelectorAll(ROWS)].filter((r) => !r.closest('[inert]'));
    if (rows.length === 0) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement);
    const chosen = rows.findIndex((r) => r.classList.contains('active'));
    let next;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = rows.length - 1;
    else if (at === -1) next = !typing && chosen !== -1 ? chosen : (e.key === 'ArrowDown' ? 0 : rows.length - 1);
    else next = (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    rows[next].focus();
  };

  if (!mounted) return null;

  // React sends events from here to the component that opened the menu: a row
  // or a sheet must not take a press on the menu as a press on itself.
  return createPortal(
    <div
      className="app-menu-layer"
      data-state={open ? 'open' : 'closing'}
      onClick={stop}
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
    >
      <div className="app-menu-backdrop" />
      <div
        {...panelProps}
        ref={panelRef}
        tabIndex={-1}
        className={`app-dropdown-menu ${className}`.trim()}
        aria-hidden={open ? undefined : true}
        style={placed || { left: 0, top: 0 }}
        onKeyDown={onKeyDown}
      >
        {open ? children : lastOpen.current}
      </div>
    </div>,
    document.body
  );
}

/** One row: icon, label, a small tag, then an amount or note and the check at the right edge. */
export function MenuItem({ icon, tag, detail, checked = false, danger = false, role = 'menuitem', children, ...buttonProps }) {
  return (
    <button
      type="button"
      role={role}
      aria-selected={role === 'option' ? checked : undefined}
      aria-current={role !== 'option' && checked ? 'true' : undefined}
      {...buttonProps}
      className={`app-dropdown-item${checked ? ' active' : ''}${danger ? ' danger' : ''}`}
    >
      {icon && <span className="app-dropdown-icon">{icon}</span>}
      <span className="app-dropdown-label">{children}</span>
      {tag && <span className="app-dropdown-tag">{tag}</span>}
      {detail && <span className="app-dropdown-detail tabular-nums">{detail}</span>}
      {checked && <CheckIcon size={14} strokeWidth={2.6} className="app-dropdown-check" />}
    </button>
  );
}

export function MenuHeading({ children }) {
  return <div className="app-dropdown-heading" role="presentation">{children}</div>;
}

/**
 * A row that folds its options open under it, with the chosen one named at its
 * right edge. A pick folds it again and leaves the menu open. The folded options
 * stay on the page, so the menu keeps its width.
 */
export function MenuGroup({ label, value, options, onChange, open, onToggle }) {
  const id = useId();
  const rowRef = useRef(null);
  const chosen = options.find((o) => o.value === value) || options[0];

  const pick = (next) => {
    rowRef.current?.focus({ preventScroll: true });
    onChange(next);
    onToggle();
  };

  return (
    <div className="app-dropdown-group" role="none">
      <button
        ref={rowRef}
        type="button"
        role="menuitem"
        aria-label={`${label}: ${chosen.label}`}
        aria-expanded={open}
        aria-controls={id}
        className="app-dropdown-item"
        onClick={onToggle}
      >
        <span className="app-dropdown-label">{label}</span>
        <span className="app-dropdown-detail">{chosen.label}</span>
        <MenuChevron size={10} />
      </button>
      <div id={id} className="app-dropdown-fold" role="group" aria-label={label} aria-hidden={!open} inert={open ? undefined : ''}>
        <div role="none">
          {options.map((o) => (
            <MenuItem key={o.value} checked={o.value === chosen.value} onClick={() => pick(o.value)}>{o.label}</MenuItem>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * A row of colours to pick from, with the chosen one named at the right edge.
 * A pick shows at once and leaves the menu open. Left and Right move along it.
 */
export function MenuSwatches({ label, value, options, onChange }) {
  const chosen = options.find((o) => o.value === value) || options[0];
  const onKeyDown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    (e.key === 'ArrowRight' ? e.target.nextElementSibling : e.target.previousElementSibling)?.focus();
  };
  return (
    <div role="group" aria-label={label}>
      <div className="app-dropdown-swatches-head">
        <span className="app-dropdown-icon"><span className="app-dropdown-dot" /></span>
        <span className="app-dropdown-label">{label}</span>
        <span className="app-dropdown-detail">{chosen.label}</span>
      </div>
      <div className="app-dropdown-swatches" role="none" onKeyDown={onKeyDown}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="menuitemradio"
            aria-checked={o.value === chosen.value}
            aria-label={o.label}
            title={o.label}
            className="app-dropdown-swatch"
            onClick={() => onChange(o.value)}
          >
            <span data-swatch={o.value}>{o.value === 'system' && <MonitorIcon size={12} />}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function MenuDivider() {
  return <div className="app-dropdown-divider" role="separator" />;
}

/** The arrow on a trigger; it turns while the trigger's menu is open. */
export function MenuChevron({ size = 12 }) {
  return <span className="app-menu-chevron" aria-hidden="true"><ChevronDownIcon size={size} /></span>;
}

/** Opens a closed menu with the arrow keys, for its trigger's onKeyDown. */
export function openWithArrows(open) {
  return (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    open();
  };
}
