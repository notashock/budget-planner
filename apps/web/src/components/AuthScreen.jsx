import React, { useState } from 'react';
import legal from '../legal.json';
import { AppIcon } from './AppIcon.jsx';
import { LegalLinks } from './LegalPage.jsx';

const TITLES = { login: 'Budget Planner', register: 'Create your account', forgot: 'Reset password' };

/** One row for a code from an email; phones and browsers offer to fill it in. */
export function CodeInput({ id, className, value, onChange }) {
  return (
    <input id={id} className={className} type="text" inputMode="numeric" autoComplete="one-time-code" required autoFocus
      maxLength={6} pattern="[0-9]{6}" title="6 digits" placeholder="6 digits"
      value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} />
  );
}

/**
 * Sign in, create account and reset password, in the same grouped style as first-run
 * setup. The last two send a code to the email and then ask for it; `onRegister`
 * answers { codeSent } unless the server signed the user up without one.
 * `notice` is shown in the error line on arrival (e.g. an expired session).
 */
export function AuthScreen({ onLogin, onRegister, onConfirmRegister, onForgotPassword, onResetPassword, notice = '' }) {
  const [mode, setMode] = useState('login');
  const [codeSent, setCodeSent] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState(notice);
  const [loading, setLoading] = useState(false);

  const goTo = (next) => {
    setMode(next);
    setCodeSent(false);
    setCode('');
    setError('');
    if (next === 'forgot' || mode === 'forgot') setPassword('');
  };

  const run = async (action) => {
    setError('');
    setLoading(true);
    try {
      await action();
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const sendCode = async () => {
    const res = mode === 'register' ? await onRegister(email, password) : await onForgotPassword(email);
    if (!res?.codeSent) return;
    setCode('');
    setCodeSent(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    run(() => {
      if (mode === 'login') return onLogin(email, password);
      if (!codeSent) return sendCode();
      return (mode === 'register' ? onConfirmRegister : onResetPassword)({ email, password, code });
    });
  };

  const newPassword = mode !== 'login';
  const askPassword = mode === 'forgot' ? codeSent : !codeSent;
  const submitLabel = {
    login: 'Sign in',
    register: codeSent ? 'Confirm' : 'Create account',
    forgot: codeSent ? 'Set password' : 'Send code'
  }[mode];

  return (
    <div className="ob-screen">
      <div className="ob-card">
        <div className="ob-topbar" />
        <form className="ob-page ob-auth" onSubmit={handleSubmit}>
          <AppIcon className="ob-appmark" />
          <h1 className="ob-title">{TITLES[mode]}</h1>
          <p className="ob-subtitle">{codeSent ? `Code sent to ${email.trim()}` : 'See where your money goes.'}</p>

          {mode !== 'forgot' && !codeSent && (
            <div className="ob-segmented" role="radiogroup" aria-label="Sign in or create account">
              {[['Sign in', 'login'], ['Create account', 'register']].map(([label, value]) => (
                <button key={label} type="button" role="radio" aria-checked={mode === value}
                  className={`ob-segment ${mode === value ? 'on' : ''}`} onClick={() => goTo(value)}>
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="ob-group">
            {!codeSent && (
              <label className="ob-row" htmlFor="auth-email">
                <span className="ob-row-label">Email</span>
                <input id="auth-email" className="ob-input" type="email" autoComplete="username" required autoFocus
                  placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
            )}
            {codeSent && (
              <label className="ob-row" htmlFor="auth-code">
                <span className="ob-row-label">Code</span>
                <CodeInput id="auth-code" className="ob-input" value={code} onChange={setCode} />
              </label>
            )}
            {askPassword && (
              <label className="ob-row" htmlFor="auth-password">
                <span className="ob-row-label">{mode === 'forgot' ? 'New password' : 'Password'}</span>
                <input id="auth-password" className="ob-input" type="password" required
                  autoComplete={newPassword ? 'new-password' : 'current-password'}
                  placeholder={newPassword ? 'At least 8 characters' : 'Required'}
                  value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
            )}
          </div>

          {error && <p className="ob-error" role="alert">{error}</p>}

          <div className="ob-footer">
            <button type="submit" className="ob-primary" disabled={loading}>
              {loading ? 'Please wait…' : submitLabel}
            </button>
            {mode === 'login' && (
              <button type="button" className="ob-link" onClick={() => goTo('forgot')}>Forgot password?</button>
            )}
            {codeSent && (
              <button type="button" className="ob-link" disabled={loading} onClick={() => run(sendCode)}>Send a new code</button>
            )}
            {(mode === 'forgot' || codeSent) && (
              <button type="button" className="ob-link" onClick={() => goTo(mode === 'register' ? 'register' : 'login')}>Back</button>
            )}
            {mode === 'register' ? <LegalLinks prefix="Signing up accepts the" joiner="and" /> : <LegalLinks />}
            <p className="ob-notice">{legal.notice}</p>
          </div>
        </form>
      </div>
    </div>
  );
}
