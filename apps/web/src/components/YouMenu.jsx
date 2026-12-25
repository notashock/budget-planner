import React, { useState, useMemo, useRef } from 'react';
import { getSalaryWindowStatus } from '@budget/engine';
import {
  SunIcon,
  MoonIcon,
  MonitorIcon,
  LogOutIcon,
  SparklesIcon,
  LockIcon,
  UserIcon,
  BuildingLibraryIcon,
  ShieldAlertIcon
} from './Icons.jsx';
import { MenuDivider, MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/** The "You" menu: on the phone dock and at the foot of the web sidebar. */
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
  const triggerRef = useRef(null);
  const [open, setOpen] = useState(false);

  const salaryLockStatus = useMemo(() => {
    return getSalaryWindowStatus(currentMonth);
  }, [currentMonth]);


  if (!user) return null;

  const pick = (run) => () => {
    setOpen(false);
    run?.();
  };
  const ThemeIcon = themeMode === 'system' ? MonitorIcon : themeMode === 'dark' ? MoonIcon : SunIcon;
  const SalaryIcon = salaryLockStatus.isLocked ? LockIcon : BuildingLibraryIcon;

  return (
    <div className={`you-menu ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className="header-avatar-btn"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={openWithArrows(() => setOpen(true))}
        title={`Account: ${user.name || user.email || 'User'}`}
        aria-label="Account Settings"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <UserIcon size={15} />
      </button>

      <MenuPanel open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} role="menu" aria-label="Account Settings">
        <div className="app-dropdown-profile">
          <div className="app-dropdown-profile-name">{user.name || 'User'}</div>
          {user.email && <div className="app-dropdown-profile-mail">{user.email}</div>}
        </div>
        <MenuDivider />

        {(currentMonth || canSetUpSalary) && (
          <MenuItem data-testid="link-salary-safeline-btn" icon={<SalaryIcon size={14} />} onClick={pick(onOpenSalarySafeline)}>
            Salary schedule
          </MenuItem>
        )}
        <MenuItem data-testid="open-assistant-btn" icon={<SparklesIcon size={14} />} onClick={pick(() => onSelectTab?.('assistant'))}>
          Assistant
        </MenuItem>
        <MenuItem data-testid="cycle-theme-btn" icon={<ThemeIcon size={14} />} onClick={pick(onCycleTheme)}>
          {`Appearance: ${themeMode === 'system' ? 'System' : themeMode === 'dark' ? 'Dark' : 'Light'}`}
        </MenuItem>
        {onCycleAccent && (
          <MenuItem data-testid="cycle-accent-btn" icon={<span className="app-dropdown-dot" />} onClick={pick(onCycleAccent)}>
            {`Accent: ${accentMode === 'system' ? 'System colors' : 'Green'}`}
          </MenuItem>
        )}

        <MenuItem icon={<ShieldAlertIcon size={14} />} onClick={pick(() => window.open('/terms', '_blank', 'noopener'))}>
          Terms and privacy
        </MenuItem>

        <MenuDivider />
        {onLogoutEverywhere && (
          <MenuItem icon={<LogOutIcon size={14} />} onClick={pick(onLogoutEverywhere)}>Sign out everywhere</MenuItem>
        )}
        <MenuItem icon={<LogOutIcon size={14} />} danger onClick={pick(onLogout)}>Sign out</MenuItem>
      </MenuPanel>
    </div>
  );
}
