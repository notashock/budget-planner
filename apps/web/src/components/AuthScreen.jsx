import React, { useState } from 'react';
import legal from '../legal.json';
import { AppIcon } from './AppIcon.jsx';
import { LegalLinks } from './LegalPage.jsx';

/**
 * Sign in / create account, in the same grouped style as first-run setup.
 * `notice` is shown in the error line on arrival (e.g. an expired session).
 */
export function AuthScreen({ onLogin, onRegister, notice = '' }) {
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(notice);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (isRegister) await onRegister(email, password);
      else await onLogin(email, password);
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ob-screen">
      <div className="ob-card">
        <div className="ob-topbar" />
        <form className="ob-page ob-auth" onSubmit={handleSubmit}>
          <AppIcon className="ob-appmark" />
          <h1 className="ob-title">{isRegister ? 'Create your account' : 'Budget Planner'}</h1>
          <p className="ob-subtitle">See where your money goes.</p>

          <div className="ob-segmented" role="radiogroup" aria-label="Sign in or create account">
            {[['Sign in', false], ['Create account', true]].map(([label, reg]) => (
              <button key={label} type="button" role="radio" aria-checked={isRegister === reg}
                className={`ob-segment ${isRegister === reg ? 'on' : ''}`}
                onClick={() => { setIsRegister(reg); setError(''); }}>
                {label}
              </button>
            ))}
          </div>

          <div className="ob-group">
            <label className="ob-row" htmlFor="auth-email">
              <span className="ob-row-label">Email</span>
              <input id="auth-email" className="ob-input" type="email" autoComplete="username" required autoFocus
                placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="ob-row" htmlFor="auth-password">
              <span className="ob-row-label">Password</span>
              <input id="auth-password" className="ob-input" type="password" required
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                placeholder={isRegister ? 'At least 8 characters' : 'Required'}
                value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </div>

          {error && <p className="ob-error" role="alert">{error}</p>}

          <div className="ob-footer">
            <button type="submit" className="ob-primary" disabled={loading}>
              {loading ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}
            </button>
            {isRegister ? <LegalLinks prefix="Signing up accepts the" joiner="and" /> : <LegalLinks />}
            <p className="ob-notice">{legal.notice}</p>
          </div>
        </form>
      </div>
    </div>
  );
}
