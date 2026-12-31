import React, { useState } from 'react';
import { CodeInput } from './AuthScreen.jsx';
import { Sheet } from './ui/Sheet.jsx';

const TITLES = { password: 'Change password', email: 'Change email', confirm: 'Confirm email', google: 'Connect Google' };

const titleOf = (kind, user) => {
  if (kind === 'google' && user.google?.email) return 'Google';
  if (kind === 'password' && user.hasPassword === false) return 'Set password';
  return TITLES[kind];
};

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

/** Google asks nothing of its own here: disconnect the account, or type the password to connect one. */
function GoogleForm({ user, googleAsk, onLinkGoogle, onDisconnectGoogle, requestClose }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const connected = user.google?.email;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await (connected ? onDisconnectGoogle() : onLinkGoogle(password));
      requestClose();
    } catch (err) {
      setError(err?.message || 'Could not save. Please try again.');
      setBusy(false);
    }
  };

  if (!connected && !googleAsk) return null;
  return (
    <form className="form-stack" onSubmit={submit} data-testid="account-google-form">
      <div className="sheet-group">
        {connected
          ? <Row label="Account" id="google-account"><input id="google-account" className="sheet-row-input" readOnly value={connected} /></Row>
          : <PasswordRow label="Password" id="account-password" value={password} onChange={setPassword} />}
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="sheet-actions">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Please wait…' : connected ? 'Disconnect' : 'Connect'}</button>
      </div>
    </form>
  );
}

function Form({ kind, user, onChangePassword, onSendPasswordCode, onRequestEmail, onConfirmEmail, requestClose }) {
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  // Signed up with Google: a code stands in for the current password
  const setting = kind === 'password' && user.hasPassword === false;
  const [email, setEmail] = useState(kind === 'confirm' || setting ? user.email : '');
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
    await (setting ? onSendPasswordCode() : onRequestEmail(email, password));
    setCode('');
    setCodeSent(true);
  };

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if ((kind !== 'password' || setting) && !codeSent) return sendCode();
      if (setting) await onChangePassword('', newPassword, code);
      else if (kind === 'password') await onChangePassword(password, newPassword);
      else await onConfirmEmail(code);
      return requestClose();
    });
  };

  const label = kind === 'password' && !setting ? 'Change password' : codeSent && setting ? 'Set password' : codeSent ? 'Confirm' : 'Send code';

  return (
    <form className="form-stack" onSubmit={submit} data-testid="account-security-form">
      {codeSent && <p className="field-hint">{`Code sent to ${email.trim()}`}</p>}
      <div className="sheet-group">
        {codeSent ? (
          <>
            <Row label="Code" id="account-code">
              <CodeInput id="account-code" className="sheet-row-input" value={code} onChange={setCode} />
            </Row>
            {setting && <PasswordRow label="New password" id="account-new-password" value={newPassword} onChange={setNewPassword} isNew />}
          </>
        ) : (
          <>
            {(kind !== 'password' || setting) && (
              <Row label={kind === 'email' ? 'New email' : 'Email'} id="account-email">
                <input id="account-email" className="sheet-row-input" type="email" autoComplete="email" required
                  readOnly={kind !== 'email'} placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Row>
            )}
            {!setting && <PasswordRow label={kind === 'password' ? 'Current password' : 'Password'} id="account-password" value={password} onChange={setPassword} />}
            {kind === 'password' && !setting && <PasswordRow label="New password" id="account-new-password" value={newPassword} onChange={setNewPassword} isNew />}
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
 * `kind` is 'password', 'email', 'confirm' or 'google'; null closes it.
 */
export function AccountSecuritySheet({ kind, onClose, ...props }) {
  return (
    <Sheet isOpen={Boolean(kind)} onClose={onClose} title={kind ? titleOf(kind, props.user) : undefined} maxWidth="440px">
      {({ requestClose }) => kind && (kind === 'google'
        ? <GoogleForm requestClose={requestClose} {...props} />
        : <Form key={kind} kind={kind} requestClose={requestClose} {...props} />)}
    </Sheet>
  );
}
