export const MENU_GAP = 6;
export const MENU_MARGIN = 8;
export const MENU_MAX_HEIGHT = 420;

/**
 * Where a menu goes, given its trigger's box. It opens under the trigger, or
 * above it when there is more room there and it does not fit below; it lines up
 * with one edge of the trigger and always stays inside the visible area.
 *
 * `side` keeps a menu that is already open on the side it opened on.
 * The result is a fixed-position style, the side, and the point it grows from.
 */
export function placeMenu({ anchor, width, height, view, align = 'start', side, maxHeight = MENU_MAX_HEIGHT }) {
  const below = view.bottom - anchor.bottom - MENU_GAP - MENU_MARGIN;
  const above = anchor.top - view.top - MENU_GAP - MENU_MARGIN;
  const wanted = Math.min(height, maxHeight);
  const opens = side || (wanted > below && above > below ? 'up' : 'down');

  const fitted = Math.min(width, view.right - view.left - MENU_MARGIN * 2);
  const left = Math.max(
    view.left + MENU_MARGIN,
    Math.min(align === 'end' ? anchor.right - fitted : anchor.left, view.right - fitted - MENU_MARGIN)
  );
  const growsFrom = Math.max(0, Math.min((anchor.left + anchor.right) / 2 - left, fitted));

  return {
    side: opens,
    style: {
      left,
      ...(opens === 'up'
        ? { bottom: view.layoutHeight - anchor.top + MENU_GAP }
        : { top: anchor.bottom + MENU_GAP }),
      maxHeight: Math.max(120, Math.min(maxHeight, opens === 'up' ? above : below)),
      transformOrigin: `${growsFrom}px ${opens === 'up' ? '100%' : '0%'}`
    }
  };
}

/** The part of the page that can be seen: an on-screen keyboard takes some away. */
export function visibleArea() {
  const vv = window.visualViewport;
  const layoutHeight = window.innerHeight;
  const layoutWidth = document.documentElement.clientWidth || window.innerWidth;
  if (!vv) return { top: 0, left: 0, right: layoutWidth, bottom: layoutHeight, layoutHeight };
  return {
    top: vv.offsetTop,
    left: vv.offsetLeft,
    right: Math.min(vv.offsetLeft + vv.width, layoutWidth),
    bottom: vv.offsetTop + vv.height,
    layoutHeight
  };
}
