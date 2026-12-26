/**
 * What the user is viewing right now: an opened entry or a search. The floating
 * + stays away meanwhile. A firm hold outlasts scrolling up.
 */
let holder = null; // { by, firm, at }
const listeners = new Set();

function set(next) {
  holder = next;
  listeners.forEach((l) => l());
}

export const holdView = (by, { firm = false } = {}) => set({ by, firm, at: Date.now() });
/** Does nothing once something else is being viewed */
export const releaseView = (by) => { if (holder?.by === by) set(null); };
/** The user moved on from what is open, by scrolling up */
export const leaveView = () => { if (holder && !holder.firm) set(null); };

export const isViewing = () => holder !== null;
/** Just opened: the page is still moving to show it, which is not the user scrolling */
export const isSettling = () => holder !== null && Date.now() - holder.at < 600;
export const onViewingChange = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
