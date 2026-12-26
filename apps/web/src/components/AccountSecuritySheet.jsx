import React, { useState } from 'react';
import { CodeInput } from './AuthScreen.jsx';
import { Sheet } from './ui/Sheet.jsx';

const TITLES = { password: 'Change password', email: 'Change email', confirm: 'Confirm email' };

function Row({ label, id, children }) {
  return (
    <div className="sheet-row">
      <label className="sheet-row-label" htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

function PasswordRow({ label, id, value, onChange, isNew = false }) {
  return (
    <Row label={label} id={id}>
      <input id={id} className="sheet-row-input" type="password" required
        autoComplete={isNew ? 'new-password' : 'current-password'} placeholder={isNew ? 'At least 8 characters' : 'Required'}
        value={value} onChange={(e) => onChange(e.target.value)} />
    </Row>
  );
}

function Form({ kind, user, onChangePassword, onRequestEmail, onConfirmEmail, requestClose }) {
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [email, setEmail] = useState(kind === 'confirm' ? user.email : '');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (action) => {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(err?.message || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    await onRequestEmail(email, password);
    setCode('');
    setCodeSent(true);
  };

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (kind !== 'password' && !codeSent) return sendCode();
      if (kind === 'password') await onChangePassword(password, newPassword);
      else await onConfirmEmail(code);
      return requestClose();
    });
  };

  const label = kind === 'password' ? 'Change password' : codeSent ? 'Confirm' : 'Send code';

  return (
    <form className="form-stack" onSubmit={submit} data-testid="account-security-form">
      {codeSent && <p className="field-hint">{`Code sent to ${email.trim()}`}</p>}
      <div className="sheet-group">
        {codeSent ? (
          <Row label="Code" id="account-code">
            <CodeInput id="account-code" className="sheet-row-input" value={code} onChange={setCode} />
          </Row>
        ) : (
          <>
            {kind !== 'password' && (
              <Row label={kind === 'email' ? 'New email' : 'Email'} id="account-email">
                <input id="account-email" className="sheet-row-input" type="email" autoComplete="email" required
                  readOnly={kind === 'confirm'} placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Row>
            )}
            <PasswordRow label={kind === 'password' ? 'Current password' : 'Password'} id="account-password" value={password} onChange={setPassword} />
            {kind === 'password' && <PasswordRow label="New password" id="account-new-password" value={newPassword} onChange={setNewPassword} isNew />}
          </>
        )}
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Please wait…' : label}</button>
        {codeSent && <button type="button" className="link-btn" disabled={busy} onClick={() => run(sendCode)}>Send a new code</button>}
      </div>
    </form>
  );
}

/**
 * Change the password, move the account to a new email, or confirm the one it has.
 * `kind` is 'password', 'email' or 'confirm'; null closes it.
 */
export function AccountSecuritySheet({ kind, onClose, ...props }) {
  return (
    <Sheet isOpen={Boolean(kind)} onClose={onClose} title={TITLES[kind]} maxWidth="440px">
      {({ requestClose }) => kind && <Form key={kind} kind={kind} requestClose={requestClose} {...props} />}
    </Sheet>
  );
}
