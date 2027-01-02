import { haptics } from './haptics.js';

const PRESSABLE = 'button, a[href], summary, label, select, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], '
  + '[role="checkbox"], [role="radio"], input:is([type="checkbox"], [type="radio"], [type="button"], [type="submit"])';

/**
 * A light tick for every press on something that can be pressed, in one place for
 * the whole app, as on Android (press_tick.dart). A click is a finished press, so
 * scrolling is silent. Anything the press does that has a feel of its own follows
 * it and replaces the tick.
 */
export function listenForPresses(root = document) {
  const click = (e) => {
    if (e.pointerType !== 'touch') return;
    const target = e.target.closest?.(PRESSABLE);
    if (!target || target.matches(':disabled, [aria-disabled="true"]')) return;
    // A text field's label only moves the cursor there
    if (target.matches('label') && !/^(checkbox|radio)$/.test(target.control?.type ?? '')) return;
    haptics.select();
  };
  root.addEventListener('click', click, true);
  return () => root.removeEventListener('click', click, true);
}
