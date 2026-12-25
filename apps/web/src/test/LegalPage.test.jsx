import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import legal from '../legal.json';
import { AuthScreen } from '../components/AuthScreen.jsx';
import { LegalPage, legalDocFor } from '../components/LegalPage.jsx';

describe('Terms and privacy', () => {
  it('opens only on its own paths', () => {
    expect(legalDocFor('/terms')).toBe('terms');
    expect(legalDocFor('/privacy/')).toBe('privacy');
    expect(legalDocFor('/')).toBeNull();
    expect(legalDocFor('/constructor')).toBeNull();
  });

  it.each(['terms', 'privacy'])('shows every section of %s', (doc) => {
    render(<LegalPage doc={doc} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(legal[doc].title);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(legal[doc].sections.length);
    expect(screen.getByText(legal.notice)).toBeInTheDocument();
  });

  it('is linked from sign-in and named when signing up', () => {
    render(<AuthScreen onLogin={vi.fn()} onRegister={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByText(legal.notice)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Create account' }));
    expect(screen.getByText(/Signing up accepts the/)).toBeInTheDocument();
  });
});
