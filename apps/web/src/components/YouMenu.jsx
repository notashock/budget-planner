import React, { useEffect, useState, useMemo, useRef } from 'react';
import { getSalaryWindowStatus } from '@budget/engine';
import {
  SunIcon,
  MoonIcon,
  MonitorIcon,
  LogOutIcon,
  SparklesIcon,
  LockIcon,
  MailIcon,
  InboxIcon,
  UserIcon,
  BuildingLibraryIcon,
  ShieldAlertIcon
} from './Icons.jsx';
import { GoogleIcon } from './GoogleIcon.jsx';
import { MenuDivider, MenuItem, MenuPanel, MenuSwatches, openWithArrows } from './ui/Menu.jsx';
import { ACCENTS } from '../utils/accents.js';

/** The "You" menu: on the phone dock and at the foot of the web sidebar. */
export function YouMenu({
  user,
  currentMonth,
  canSetUpSalary = false,
  onOpenSalarySafeline,
  onLogout,
  onLogoutEverywhere,
  onOpenAccount,
  onOpenDetected,
  onOpenProfile,
  loadProfile,
  themeMode = 'system',
  onCycleTheme,
  accentMode = 'mono',
  onChangeAccent,
  onSelectTab,
  className = ''
}) {
  const triggerRef = useRef(null);
  const [open, setOpen] = useState(false);
  // { profile, followers } as of the last time the menu opened
  const [social, setSocial] = useState(null);

  useEffect(() => {
    if (!open || !loadProfile) return undefined;
    let current = true;
    loadProfile().then((data) => current && setSocial(data)).catch(() => {});
    return () => { current = false; };
  }, [open, loadProfile]);
  // Someone else may have signed in
  useEffect(() => setSocial(null), [user?.id]);
  const requests = (social?.followers || []).filter((f) => f.status === 'pending').length;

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

      <MenuPanel open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} maxHeight={640} role="menu" aria-label="Account Settings">
        <div className="app-dropdown-profile">
          <div className="app-dropdown-profile-name">{social?.profile?.name || user.name || 'User'}</div>
          {user.email && <div className="app-dropdown-profile-mail">{user.email}</div>}
        </div>
        <MenuDivider />

        {onOpenProfile && (
          <MenuItem icon={<UserIcon size={14} />} tag={requests ? `${requests} new` : null} onClick={pick(onOpenProfile)}>
            Profile
          </MenuItem>
        )}
        {(currentMonth || canSetUpSalary) && (
          <MenuItem data-testid="link-salary-safeline-btn" icon={<SalaryIcon size={14} />} onClick={pick(onOpenSalarySafeline)}>
            Salary schedule
          </MenuItem>
        )}
        {onOpenDetected && (
          <MenuItem data-testid="open-detected-btn" icon={<InboxIcon size={14} />} onClick={pick(onOpenDetected)}>
            Detected transactions
          </MenuItem>
        )}
        <MenuItem data-testid="open-assistant-btn" icon={<SparklesIcon size={14} />} onClick={pick(() => onSelectTab?.('assistant'))}>
          Assistant
        </MenuItem>
        <MenuItem data-testid="cycle-theme-btn" icon={<ThemeIcon size={14} />} onClick={pick(onCycleTheme)}>
          {`Appearance: ${themeMode === 'system' ? 'System' : themeMode === 'dark' ? 'Dark' : 'Light'}`}
        </MenuItem>
        {onChangeAccent && <MenuSwatches label="Accent" value={accentMode} options={ACCENTS} onChange={onChangeAccent} />}

        <MenuItem icon={<ShieldAlertIcon size={14} />} onClick={pick(() => window.open('/terms', '_blank', 'noopener'))}>
          Terms and privacy
        </MenuItem>

        <MenuDivider />
        {onOpenAccount && (
          <>
            {user.emailVerified === false && (
              <MenuItem icon={<MailIcon size={14} />} onClick={pick(() => onOpenAccount('confirm'))}>Confirm email</MenuItem>
            )}
            {user.hasPassword !== false && (
              <MenuItem icon={<MailIcon size={14} />} onClick={pick(() => onOpenAccount('email'))}>Change email</MenuItem>
            )}
            <MenuItem icon={<LockIcon size={14} />} onClick={pick(() => onOpenAccount('password'))}>
              {user.hasPassword === false ? 'Set password' : 'Change password'}
            </MenuItem>
            {(user.google?.available || user.google?.email) && (
              <MenuItem icon={<GoogleIcon size={14} />} onClick={pick(() => onOpenAccount('google'))}>
                {user.google.email ? 'Google connected' : 'Connect Google'}
              </MenuItem>
            )}
          </>
        )}
        {onLogoutEverywhere && (
          <MenuItem icon={<LogOutIcon size={14} />} onClick={pick(onLogoutEverywhere)}>Sign out everywhere</MenuItem>
        )}
        <MenuItem icon={<LogOutIcon size={14} />} danger onClick={pick(onLogout)}>Sign out</MenuItem>
      </MenuPanel>
    </div>
  );
}
