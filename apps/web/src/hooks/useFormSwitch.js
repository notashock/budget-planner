import { useCallback, useLayoutEffect, useRef } from 'react';
import { SPRINGS, animateSpring, isStill } from '../components/motion/springs.js';

const TRAVEL = 32;
const LEAVE_MS = 180;

/** The parts that change with the kind of entry: everything after the amount, which stays where it is. */
function partsOf(body) {
  const column = body?.querySelector(':scope > .entry-single-col');
  return column
    ? { className: column.className, nodes: [...column.children].slice(1) }
    : { className: body?.className || '', nodes: [...(body?.children || [])] };
}

/**
 * Moves from one form to another in the entry sheet, like Android's FormSwitch:
 * a copy of the old fields slides out and fades, the new ones slide in after it
 * (from the right for a higher page), and the sheet's height follows on a spring.
 * Call `remember` just before the kind changes.
 */
export function useFormSwitch(sheetRef, page) {
  const before = useRef(null);
  const shown = useRef(page);

  const remember = useCallback(() => {
    before.current = null;
    const sheet = sheetRef.current;
    const body = sheet?.querySelector('.modal-form-scroll-body');
    if (!body || isStill()) return;
    const { className, nodes } = partsOf(body);
    if (!nodes.length) return;
    const first = nodes[0].getBoundingClientRect();
    const frame = body.getBoundingClientRect();
    const copy = document.createElement('div');
    copy.className = `${className} form-switch-old`;
    copy.setAttribute('aria-hidden', 'true');
    copy.inert = true;
    for (const node of nodes) copy.append(node.cloneNode(true));
    // Ids belong to the live fields, and a copied radio must not take their choice
    copy.querySelectorAll('[id], [name], [data-testid]').forEach((el) => ['id', 'name', 'data-testid'].forEach((a) => el.removeAttribute(a)));
    Object.assign(copy.style, {
      top: `${first.top - frame.top + body.scrollTop}px`, left: `${first.left - frame.left}px`, width: `${first.width}px`
    });
    before.current = { copy, height: sheet.getBoundingClientRect().height };
  }, [sheetRef]);

  useLayoutEffect(() => {
    if (shown.current === page) return undefined;
    const dir = page > shown.current ? 1 : -1;
    shown.current = page;
    const old = before.current;
    before.current = null;
    const sheet = sheetRef.current;
    const body = sheet?.querySelector('.modal-form-scroll-body');
    if (!body || isStill()) return undefined;

    for (const node of partsOf(body).nodes) {
      animateSpring(node, [{ transform: `translateX(${dir * TRAVEL}px)` }, { transform: 'none' }]);
      node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SPRINGS.spatial.ms * 0.6, delay: 40, easing: 'ease-out', fill: 'backwards' });
    }
    if (!old) return undefined;
    const height = sheet.getBoundingClientRect().height;
    if (Math.abs(height - old.height) > 1) {
      animateSpring(sheet, [{ height: `${old.height}px` }, { height: `${height}px` }]);
    }
    body.append(old.copy);
    old.copy.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-dir * TRAVEL}px)` }],
      { duration: LEAVE_MS, easing: 'ease-out', fill: 'forwards' }
    ).finished.catch(() => {}).then(() => old.copy.remove());
    return () => old.copy.remove();
  }, [page, sheetRef]);

  return remember;
}
