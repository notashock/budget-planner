import { useEffect, useRef } from 'react';
import { addBackLayer } from '../utils/backStack.js';

/**
 * While `active`, the Back button calls `onBack` instead of leaving the app.
 * Return false from onBack to stay open (for example to ask about unsaved input).
 */
export function useBackLayer(active, onBack) {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    if (!active) return undefined;
    return addBackLayer(() => latest.current());
  }, [active]);
}
