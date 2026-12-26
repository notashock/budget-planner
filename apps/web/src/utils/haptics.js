/**
 * Haptics on phones that have them in the browser (Android Chrome). Few on
 * purpose, as in the Android app: something saved, something refused, and a tick
 * for a choice made in a form.
 * Opening a menu or a card, switching tabs and loading stay silent.
 */
const play = (pattern) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Not allowed here: nothing to feel
  }
};

export const haptics = {
  select: () => play(6),
  confirm: () => play(12),
  reject: () => play([24, 60, 24])
};
