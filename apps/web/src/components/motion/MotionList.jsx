import React from 'react';
import { SPRINGS, animateSpring, isStill } from './springs.js';

// Many changes at once are a new list (another month, a filter), not an edit
const MAX_CHANGES = 12;

const rowsIn = (root) => [...root.querySelectorAll('[data-row]')];
const near = (rect) => rect.bottom > -200 && rect.top < window.innerHeight + 200;

/**
 * Moves a list's rows when it changes: a new row comes in, a removed one fades
 * away where it stood, the rest glide to their new places, and one whose
 * contents changed lights up. Rows are marked data-row={id} and data-value (what
 * they show). `version` is everything that decides which rows there are and what
 * they show; `still` changes when the list becomes another one, so it is just drawn.
 */
export class MotionList extends React.Component {
  constructor(props) {
    super(props);
    this.root = React.createRef();
  }

  getSnapshotBeforeUpdate(prev) {
    const { version, still } = this.props;
    if (prev.version === version || prev.still !== still || !this.root.current || isStill()) return null;
    const origin = this.root.current.getBoundingClientRect();
    return new Map(rowsIn(this.root.current).map((el) => [el.dataset.row, {
      el, group: el.parentNode, rect: el.getBoundingClientRect(), value: el.dataset.value, origin
    }]));
  }

  componentDidUpdate(_props, _state, before) {
    if (!before) return;
    const rows = rowsIn(this.root.current);
    const now = new Set(rows.map((el) => el.dataset.row));
    const gone = [...before].filter(([id]) => !now.has(id));
    const added = rows.filter((el) => !before.has(el.dataset.row));
    if (gone.length + added.length > MAX_CHANGES) return;

    // Read every place first, then animate
    const places = rows.map((el) => el.getBoundingClientRect());
    rows.forEach((el, i) => {
      const was = before.get(el.dataset.row);
      if (!was) {
        if (near(places[i])) animateSpring(el, [{ opacity: 0, transform: 'translateY(-10px) scale(0.97)' }, { opacity: 1, transform: 'none' }]);
        return;
      }
      const dy = was.rect.top - places[i].top;
      if (Math.abs(dy) > 1 && (near(places[i]) || near(was.rect))) {
        animateSpring(el, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }]);
      }
      if (was.value !== el.dataset.value && near(places[i])) {
        el.animate(
          [{ boxShadow: 'inset 0 0 0 100vmax var(--brand-subtle)' }, { boxShadow: 'inset 0 0 0 100vmax transparent' }],
          { duration: 900, easing: 'ease-in-out' }
        );
      }
    });
    gone.forEach(([, was]) => near(was.rect) && this.fadeAway(was));
  }

  /** A picture of the removed row, over the place it had. */
  fadeAway({ el, group, rect, origin }) {
    const copy = el.cloneNode(true);
    const parent = group.cloneNode(false); // for the styles a row takes from its group
    [copy, ...copy.querySelectorAll('[id], [data-testid], [data-row]')].forEach((n) => {
      ['id', 'data-testid', 'data-row'].forEach((a) => n.removeAttribute(a));
    });
    parent.removeAttribute('id');
    parent.removeAttribute('data-testid');
    parent.setAttribute('aria-hidden', 'true');
    parent.setAttribute('inert', '');
    parent.classList.add('motion-ghost');
    Object.assign(parent.style, {
      top: `${rect.top - origin.top}px`, left: `${rect.left - origin.left}px`, width: `${rect.width}px`, height: `${rect.height}px`
    });
    parent.append(copy);
    this.root.current.append(parent);
    // Closes at the pace the rows below move up, so an open card never lies over them
    animateSpring(
      parent,
      [{ opacity: 1, clipPath: 'inset(0 0 0 0)' }, { opacity: 0, clipPath: 'inset(0 0 100% 0)' }],
      SPRINGS.spatial, { fill: 'forwards' }
    ).finished.catch(() => {}).then(() => parent.remove());
  }

  render() {
    return <div ref={this.root} className="motion-list">{this.props.children}</div>;
  }
}
