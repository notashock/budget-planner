import { useState, useEffect } from 'react';

/**
 * Theme preference: 'system' | 'light' | 'dark', remembered in localStorage.
 * Accent preference: 'default' (green) | 'system' (OS AccentColor), remembered in localStorage.
 * Applies data-theme and data-accent on <html> and follows OS changes live.
 */
export function useThemeMode() {
  const [themeMode, setThemeMode] = useState(() => localStorage.getItem('budget_theme') || 'system');
  const [accentMode, setAccentMode] = useState(() => localStorage.getItem('budget_accent') || 'default');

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
    if (accentMode === 'system') {
      document.documentElement.setAttribute('data-accent', 'system');
    } else {
      document.documentElement.removeAttribute('data-accent');
    }
  }, [accentMode]);

  const cycleTheme = () => {
    setThemeMode((prev) => {
      if (prev === 'system') return 'light';
      if (prev === 'light') return 'dark';
      return 'system';
    });
  };

  const cycleAccent = () => {
    setAccentMode((prev) => (prev === 'system' ? 'default' : 'system'));
  };

  return { themeMode, setThemeMode, cycleTheme, accentMode, setAccentMode, cycleAccent };
}
