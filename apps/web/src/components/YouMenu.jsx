import React, { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { getSalaryWindowStatus } from '@budget/engine';
import {
  SunIcon,
  MoonIcon,
  MonitorIcon,
  LogOutIcon,
  SparklesIcon,
  LockIcon,
  UserIcon,
  BuildingLibraryIcon
} from './Icons.jsx';

/** The "You" menu: on the phone dock and at the foot of the web sidebar. Opens upward,
 * outside both: the sidebar clips what leaves it, and glass inside the dock's glass shows the page. */
export function YouMenu({
  user,
  currentMonth,
  canSetUpSalary = false,
  onOpenSalarySafeline,
  onLogout,
  onLogoutEverywhere,
  themeMode = 'system',
  onCycleTheme,
  accentMode = 'default',
  onCycleAccent,
  onSelectTab,
  className = ''
}) {
  const ref = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (!ref.current?.contains(e.target) && !menuRef.current?.contains(e.target)) setOpen(false);
    };
    const closeOnEscape = (e) => { if (e.key === 'Escape') setOpen(false); };
    const closeOnResize = () => setOpen(false);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', closeOnResize);
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', closeOnResize);
    };
  }, [open]);

  // Above the button, moved sideways as needed to stay on the screen
  useLayoutEffect(() => {
    if (!open || !ref.current || !menuRef.current) return;
    const button = ref.current.getBoundingClientRect();
    const width = menuRef.current.offsetWidth;
    const viewport = document.documentElement.clientWidth;
    setPosition({
      left: Math.max(8, Math.min(button.left, viewport - width - 8)),
      bottom: window.innerHeight - button.top + 8
    });
  }, [open]);

  const salaryLockStatus = useMemo(() => {
    return getSalaryWindowStatus(currentMonth);
  }, [currentMonth]);


  if (!user) return null;

  return (
    <div ref={ref} className={`you-menu ${className}`.trim()}>
        <button
          type="button"
          className="header-avatar-btn"
          onClick={() => setOpen((v) => !v)}
          title={`Account: ${user.name || user.email || 'User'}`}
          aria-label="Account Settings"
          aria-haspopup="true"
          aria-expanded={open}
        >
          <UserIcon size={15} />
        </button>

        {open && createPortal(
          <div
            ref={menuRef}
            className="app-dropdown-menu you-menu-panel"
            style={position || { left: 0, bottom: 0, visibility: 'hidden' }}
            onClick={() => setOpen(false)}
          >
            <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)' }}>
              <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text)' }}>
                {user.name || 'User'}
              </div>
              {user.email && (
                <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.email}
                </div>
              )}
            </div>

            {(currentMonth || canSetUpSalary) && (
              <button
                type="button"
                className="app-dropdown-item"
                data-testid="link-salary-safeline-btn"
                style={{ fontSize: 'var(--fs-xs)' }}
                onClick={() => {
                  onOpenSalarySafeline?.();
                }}
              >
                {salaryLockStatus.isLocked ? <LockIcon size={13} /> : <BuildingLibraryIcon size={13} />}
                <span>Salary schedule</span>
              </button>
            )}

            <button
              type="button"
              className="app-dropdown-item"
              data-testid="open-assistant-btn"
              style={{ fontSize: 'var(--fs-xs)' }}
              onClick={() => onSelectTab?.('assistant')}
            >
              <SparklesIcon size={13} />
              <span>Assistant</span>
            </button>

            <button
              type="button"
              className="app-dropdown-item"
              data-testid="cycle-theme-btn"
              style={{ fontSize: 'var(--fs-xs)' }}
              onClick={onCycleTheme}
            >
              {themeMode === 'system' ? <MonitorIcon size={13} /> : themeMode === 'dark' ? <MoonIcon size={13} /> : <SunIcon size={13} />}
              <span>Appearance: {themeMode === 'system' ? 'System' : themeMode === 'dark' ? 'Dark' : 'Light'}</span>
            </button>

            {onCycleAccent && (
              <button
                type="button"
                className="app-dropdown-item"
                data-testid="cycle-accent-btn"
                style={{ fontSize: 'var(--fs-xs)' }}
                onClick={onCycleAccent}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: '50%',
                    background: 'var(--brand)',
                    display: 'inline-block',
                    flexShrink: 0
                  }}
                />
                <span>Accent: {accentMode === 'system' ? 'System colors' : 'Green'}</span>
              </button>
            )}

            <div className="app-dropdown-divider" />

            {onLogoutEverywhere && (
              <button
                type="button"
                className="app-dropdown-item"
                style={{ fontSize: 'var(--fs-xs)' }}
                onClick={onLogoutEverywhere}
              >
                <LogOutIcon size={13} color="currentColor" />
                <span>Sign out everywhere</span>
              </button>
            )}

            <button
              type="button"
              className="app-dropdown-item"
              style={{ fontSize: 'var(--fs-xs)', color: 'var(--bad-ink)' }}
              onClick={onLogout}
            >
              <LogOutIcon size={13} color="currentColor" />
              <span>Sign out</span>
            </button>
          </div>,
          document.body
        )}
      </div>
  );
}
