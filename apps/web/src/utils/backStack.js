/**
 * Lets the browser's or phone's Back button close what is open (a sheet, an
 * account's page) or go back to the last tab, instead of leaving the app.
 *
 * Each open thing is a layer, and each layer has one history entry (the address
 * does not change). Back removes an entry, so the top layer closes. Closing a
 * layer with its own button removes its entry again. The two are matched up a
 * moment later, so closing one sheet and opening the next costs nothing.
 */
const KEY = 'bpLayer';
const layers = [];
let timer = null;
let moving = false; // a history.go() of ours is on its way
let listening = false;

const depth = () => Number(window.history.state?.[KEY]) || 0;

function match() {
  timer = null;
  if (moving || typeof window === 'undefined') return;
  const have = depth();
  if (layers.length < have) {
    moving = true;
    window.history.go(layers.length - have);
    return;
  }
  for (let d = have + 1; d <= layers.length; d += 1) {
    window.history.pushState({ ...window.history.state, [KEY]: d }, '');
  }
}

function schedule() {
  if (timer === null) timer = setTimeout(match, 0);
}

function onPop() {
  if (moving) {
    moving = false;
  } else {
    while (layers.length > depth()) {
      const layer = layers.pop();
      // A layer can stay open (a half-filled form asks first): it goes back on top
      if (layer.onBack() === false) {
        layers.push(layer);
        break;
      }
    }
  }
  schedule();
}

/** Adds a layer; returns the function that removes it. */
export function addBackLayer(onBack) {
  if (!listening) {
    window.addEventListener('popstate', onPop);
    listening = true;
  }
  const layer = { onBack };
  layers.push(layer);
  schedule();
  return () => {
    const i = layers.indexOf(layer);
    if (i !== -1) layers.splice(i, 1);
    schedule();
  };
}
