import { useState, useEffect } from 'react';
import { knownAccent } from '../utils/accents.js';

/**
 * Theme preference: 'system' | 'light' | 'dark', remembered in localStorage.
 * Accent preference: one of ACCENTS, 'mono' (black and white) by default, remembered in localStorage.
 * Applies data-theme and data-accent on <html> and follows OS changes live.
 */
export function useThemeMode() {
  const [themeMode, setThemeMode] = useState(() => localStorage.getItem('budget_theme') || 'system');
  const [accentMode, setAccentMode] = useState(() => knownAccent(localStorage.getItem('budget_accent')));

  useEffect(() => {
    localStorage.setItem('budget_theme', themeMode);

    const applyResolvedTheme = () => {
      let resolved = themeMode;
      if (themeMode === 'system') {
        const isDark = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        resolved = isDark ? 'dark' : 'light';
      }
      document.documentElement.setAttribute('data-theme', resolved);
    };

    applyResolvedTheme();

    if (themeMode === 'system' && typeof window !== 'undefined' && window.matchMedia) {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => applyResolvedTheme();
      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', listener);
        return () => mediaQuery.removeEventListener('change', listener);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(listener);
        return () => mediaQuery.removeListener(listener);
      }
    }
  }, [themeMode]);

  useEffect(() => {
    localStorage.setItem('budget_accent', accentMode);
    if (accentMode === 'mono') {
      document.documentElement.removeAttribute('data-accent');
    } else {
      document.documentElement.setAttribute('data-accent', accentMode);
    }
  }, [accentMode]);

  const cycleTheme = () => {
    setThemeMode((prev) => {
      if (prev === 'system') return 'light';
      if (prev === 'light') return 'dark';
      return 'system';
    });
  };

  return { themeMode, setThemeMode, cycleTheme, accentMode, setAccentMode };
}
