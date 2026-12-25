import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useThemeMode } from '../hooks/useThemeMode.js';

describe('useThemeMode', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-accent');
  });

  it('cycles system -> light -> dark -> system, applies data-theme and remembers the choice', () => {
    const { result } = renderHook(() => useThemeMode());
    expect(result.current.themeMode).toBe('system');

    act(() => result.current.cycleTheme());
    expect(result.current.themeMode).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('budget_theme')).toBe('light');

    act(() => result.current.cycleTheme());
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    act(() => result.current.cycleTheme());
    expect(result.current.themeMode).toBe('system');
  });

  it('is black and white by default, and applies and remembers a picked accent', () => {
    const { result } = renderHook(() => useThemeMode());
    expect(result.current.accentMode).toBe('mono');
    expect(document.documentElement.getAttribute('data-accent')).toBeNull();

    for (const accent of ['blue', 'system']) {
      act(() => result.current.setAccentMode(accent));
      expect(document.documentElement.getAttribute('data-accent')).toBe(accent);
      expect(localStorage.getItem('budget_accent')).toBe(accent);
    }

    act(() => result.current.setAccentMode('mono'));
    expect(document.documentElement.getAttribute('data-accent')).toBeNull();
  });

  it.each(['default', 'nonsense'])('reads a saved "%s" as black and white', (saved) => {
    localStorage.setItem('budget_accent', saved);
    const { result } = renderHook(() => useThemeMode());
    expect(result.current.accentMode).toBe('mono');
  });

  it('starts from the saved preference', () => {
    localStorage.setItem('budget_theme', 'dark');
    const { result } = renderHook(() => useThemeMode());
    expect(result.current.themeMode).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
