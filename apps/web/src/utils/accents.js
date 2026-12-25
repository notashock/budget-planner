/**
 * The accent colours to pick from. Black and white is the default and sets no
 * data-accent; the others match the accents in packages/tokens/tokens.json.
 */
export const ACCENTS = [
  { value: 'mono', label: 'Black & white' },
  { value: 'green', label: 'Green' },
  { value: 'blue', label: 'Blue' },
  { value: 'purple', label: 'Purple' },
  { value: 'pink', label: 'Pink' },
  { value: 'system', label: 'System' }
];

/** A saved choice, or black and white for none, an old 'default' or an unknown one. */
export const knownAccent = (saved) => (ACCENTS.some((a) => a.value === saved) ? saved : 'mono');
