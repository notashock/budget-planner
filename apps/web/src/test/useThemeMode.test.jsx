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

  it('toggles default (green) <-> system accent and applies data-accent', () => {
    const { result } = renderHook(() => useThemeMode());
    expect(result.current.accentMode).toBe('default');
    expect(document.documentElement.getAttribute('data-accent')).toBeNull();

    act(() => result.current.cycleAccent());
    expect(result.current.accentMode).toBe('system');
    expect(document.documentElement.getAttribute('data-accent')).toBe('system');
    expect(localStorage.getItem('budget_accent')).toBe('system');

    act(() => result.current.cycleAccent());
    expect(result.current.accentMode).toBe('default');
    expect(document.documentElement.getAttribute('data-accent')).toBeNull();
  });

  it('starts from the saved preference', () => {
    localStorage.setItem('budget_theme', 'dark');
    const { result } = renderHook(() => useThemeMode());
    expect(result.current.themeMode).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
