import React, { useEffect } from 'react';
import { SwitcherTrack } from './ui/Switcher.jsx';
import legal from '../legal.json';
import { AppIcon } from './AppIcon.jsx';
import { useThemeMode } from '../hooks/useThemeMode.js';

/** /terms and /privacy: readable without signing in, so they can be linked from anywhere. */
export const LEGAL_PATHS = { '/terms': 'terms', '/privacy': 'privacy' };

/** The legal page a path asks for, or null for the app itself. */
export const legalDocFor = (pathname) => Object.entries(LEGAL_PATHS).find(([path]) => path === pathname.replace(/\/+$/, ''))?.[1] ?? null;

/** "Terms · Privacy" links; a new tab keeps what was typed in the form. */
export function LegalLinks({ prefix = '', joiner = '·' }) {
  return (
    <p className="ob-legal">
      {prefix}{prefix && ' '}
      <a href="/terms" target="_blank" rel="noopener noreferrer">Terms</a>
      {` ${joiner} `}
      <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
    </p>
  );
}

export function LegalPage({ doc }) {
  useThemeMode();
  const { title, sections } = legal[doc];
  useEffect(() => { document.title = `${title} · Budget Planner`; }, [title]);

  return (
    <div className="ob-screen">
      <main className="ob-card legal-page">
        <a className="legal-brand" href="/"><AppIcon size={32} /> Budget Planner</a>
        <SwitcherTrack as="nav" className="ob-switcher" aria-label="Legal" count={Object.keys(LEGAL_PATHS).length} at={Object.values(LEGAL_PATHS).indexOf(doc)}>
          {Object.entries(LEGAL_PATHS).map(([path, id]) => (
            <a key={id} href={path} className={`switcher-tab ${doc === id ? 'active' : ''}`} aria-current={doc === id ? 'page' : undefined}>
              {legal[id].title}
            </a>
          ))}
        </SwitcherTrack>
        <h1 className="ob-title">{title}</h1>
        <p className="legal-meta">Updated {legal.updated}</p>
        <p className="legal-notice">{legal.notice}</p>
        {sections.map(({ heading, body }) => (
          <section key={heading}>
            <h2>{heading}</h2>
            {body.map((text) => <p key={text}>{text}</p>)}
          </section>
        ))}
      </main>
    </div>
  );
}
