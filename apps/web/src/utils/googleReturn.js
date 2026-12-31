const PREFIX = '#google?';

/** { code, state } when Google's page just sent the browser back here, else null. Taken once. */
export function takeGoogleReturn() {
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith(PREFIX)) return null;
  // Out of the address bar and the history before anything else runs
  window.history.replaceState(window.history.state, '', pathname + search);
  const params = new URLSearchParams(hash.slice(PREFIX.length));
  return { code: params.get('code') || '', state: params.get('state') || '' };
}
