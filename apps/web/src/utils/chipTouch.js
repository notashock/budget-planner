import { haptics } from './haptics.js';

/**
 * Every form chip (.entry-choice-pill), wherever it is: the fill spreads from
 * where the finger was (--tap-x, --tap-y in motion.css), and choosing one gives a tick.
 */
export function listenForChips(root = document) {
  const down = (e) => {
    const chip = e.target.closest?.('.entry-choice-pill');
    if (!chip) return;
    const box = chip.getBoundingClientRect();
    chip.style.setProperty('--tap-x', `${e.clientX - box.left}px`);
    chip.style.setProperty('--tap-y', `${e.clientY - box.top}px`);
  };
  const click = (e) => {
    if (e.target.closest?.('.entry-choice-pill:not(.is-selected):not(:disabled)')) haptics.select();
  };
  // On the way down, before React marks the chip as selected
  root.addEventListener('pointerdown', down, true);
  root.addEventListener('click', click, true);
  return () => {
    root.removeEventListener('pointerdown', down, true);
    root.removeEventListener('click', click, true);
  };
}
