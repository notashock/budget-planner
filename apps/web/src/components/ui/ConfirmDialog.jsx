import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Sheet } from './Sheet.jsx';
import { Button } from './Button.jsx';

/**
 * A small confirmation sheet that replaces window.confirm.
 * Use through the hook: `const confirm = useConfirm();`
 * `if (!(await confirm({ title: 'Delete this transaction?', confirmLabel: 'Delete', danger: true }))) return;`
 */
export function ConfirmDialog({ open, title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false, onResult }) {
  return (
    <Sheet isOpen={open} onClose={() => onResult(false)} maxWidth="380px" dataTestId="confirm-dialog" className="ui-confirm">
      {({ requestClose }) => (
        <div className="ui-confirm-body">
          <h2 className="ui-confirm-title">{title}</h2>
          {message && <p className="ui-confirm-message">{message}</p>}
          <div className="ui-confirm-actions">
            <Button onClick={() => requestClose()}>{cancelLabel}</Button>
            <Button
              variant={danger ? 'danger' : 'primary'}
              autoFocus
              onClick={() => requestClose(() => onResult(true, true))}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const resolverRef = useRef(null);

  const confirm = useCallback((options) => new Promise((resolve) => {
    resolverRef.current = resolve;
    setState(typeof options === 'string' ? { title: options } : options);
  }), []);

  // onResult(true) fires first from the confirm button; the close that follows reports false and is ignored.
  const onResult = useCallback((value) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setState(null);
    if (resolve) resolve(value);
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog open={Boolean(state)} {...(state || {})} onResult={onResult} />
    </ConfirmContext.Provider>
  );
}

/** Returns `confirm(options) => Promise<boolean>`. Falls back to window.confirm outside the provider. */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  return ctx || ((options) => Promise.resolve(
    typeof window !== 'undefined' && window.confirm(typeof options === 'string' ? options : [options.title, options.message].filter(Boolean).join('\n\n'))
  ));
}
