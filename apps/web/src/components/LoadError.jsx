import React from 'react';
import { AnimatedLogo } from './AnimatedLogo.jsx';
import { XIcon } from './Icons.jsx';
import { Button } from './ui/Button.jsx';

/** Full screen: nothing could be loaded, so there is nothing to show behind it. */
export function LoadErrorScreen({ title, message, onRetry, onSignOut = null }) {
  return (
    <div className="app-splash-screen load-error-screen" role="alert" data-testid="load-error-screen">
      <AnimatedLogo size={36} />
      <h1 className="load-error-title">{title}</h1>
      <p className="load-error-message">{message}</p>
      <div className="load-error-actions">
        <Button variant="primary" onClick={() => onRetry()}>Retry</Button>
        {onSignOut && <Button variant="ghost" onClick={() => onSignOut()}>Sign out</Button>}
      </div>
    </div>
  );
}

/** Above the screen: the data below is what loaded before, not what was asked for. */
export function LoadErrorBanner({ message, onRetry, onDismiss }) {
  return (
    <div className="load-error-banner" role="alert" data-testid="load-error-banner">
      <span className="load-error-banner-text">{message}</span>
      <Button size="sm" onClick={() => onRetry()}>Retry</Button>
      <button type="button" className="load-error-banner-close" onClick={onDismiss} aria-label="Dismiss">
        <XIcon size={14} />
      </button>
    </div>
  );
}
