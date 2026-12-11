import React from 'react';
import { Sheet } from './ui/Sheet.jsx';

/**
 * Kept so existing modals keep working while they move to <Sheet> directly.
 * Same props as before; the motion is now CSS (no GSAP) and Escape closes.
 * @deprecated import { Sheet } from './ui/Sheet.jsx'
 */
export function AnimatedModal(props) {
  return <Sheet {...props} />;
}
