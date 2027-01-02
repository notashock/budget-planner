/**
 * Haptics on phones that have them in the browser (Android Chrome), as in the
 * Android app: a light tick for every press (pressHaptics.js) and for a choice
 * made by dragging, and a feel of their own for something saved or refused.
 * Loading and scrolling stay silent.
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
