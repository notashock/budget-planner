import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthScreen } from '../components/AuthScreen.jsx';
import { AccountSecuritySheet } from '../components/AccountSecuritySheet.jsx';
import { YouMenu } from '../components/YouMenu.jsx';
import { takeGoogleReturn } from '../utils/googleReturn.js';

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const google = (email = null) => ({ available: true, email });

describe('Continue with Google', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('stands next to email and password on both tabs, only when the server offers it', () => {
    const onGoogle = vi.fn().mockResolvedValue();
    const { rerender } = render(<AuthScreen onGoogle={onGoogle} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Create account' }));
    expect(screen.getByLabelText('Email')).toBeTruthy();
    press('Continue with Google');
    expect(onGoogle).toHaveBeenCalledOnce();
    rerender(<AuthScreen onGoogle={null} />);
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
  });

  it('asks for the password once, and offers the reset when it is forgotten', async () => {
    const onLinkGoogle = vi.fn().mockRejectedValue(new Error('That password is wrong'));
    const onForgotPassword = vi.fn().mockResolvedValue({ codeSent: true });
    render(<AuthScreen onGoogle={vi.fn()} googleAsk={{ email: 'a@gmail.com' }} onLinkGoogle={onLinkGoogle} onForgotPassword={onForgotPassword} />);
    expect(screen.getByText('a@gmail.com')).toBeTruthy();
    expect(screen.queryByLabelText('Email')).toBeNull();
    type('Password', 'Wrong123!');
    press('Connect and sign in');
    expect((await screen.findByRole('alert')).textContent).toBe('That password is wrong');
    expect(onLinkGoogle).toHaveBeenCalledWith('Wrong123!');
    press('Forgot password?');
    press('Send code');
    await waitFor(() => expect(onForgotPassword).toHaveBeenCalledWith('a@gmail.com'));
  });

  it('takes what Google sent back out of the address bar, once', () => {
    expect(takeGoogleReturn()).toBeNull();
    window.history.replaceState(null, '', '/?x=1#google?code=4%2F0Ab&state=s.t.u');
    expect(takeGoogleReturn()).toEqual({ code: '4/0Ab', state: 's.t.u' });
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?x=1');
    expect(takeGoogleReturn()).toBeNull();
  });

  it('can be connected from the You menu', () => {
    const onOpenAccount = vi.fn();
    const { rerender } = render(<YouMenu user={{ id: 'u', email: 'a@x.com', hasPassword: true, google: google() }} onOpenAccount={onOpenAccount} />);
    press('Account Settings');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Connect Google' }));
    expect(onOpenAccount).toHaveBeenCalledWith('google');
    rerender(<YouMenu user={{ id: 'u', email: 'a@x.com', hasPassword: false, google: google('a@gmail.com') }} onOpenAccount={onOpenAccount} />);
    press('Account Settings');
    expect(screen.getByRole('menuitem', { name: 'Google connected' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Set password' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Change email' })).toBeNull();
  });

  it('connects with the password, and disconnects', async () => {
    const props = { kind: 'google', onClose: vi.fn(), onLinkGoogle: vi.fn().mockResolvedValue(), onDisconnectGoogle: vi.fn().mockResolvedValue() };
    const { unmount } = render(<AccountSecuritySheet {...props} user={{ google: google() }} googleAsk={{ email: 'a@x.com' }} />);
    type('Password', 'Password123!');
    press('Connect');
    await waitFor(() => expect(props.onLinkGoogle).toHaveBeenCalledWith('Password123!'));
    unmount();
    render(<AccountSecuritySheet {...props} user={{ google: google('a@gmail.com') }} />);
    expect(screen.getByLabelText('Account').value).toBe('a@gmail.com');
    press('Disconnect');
    await waitFor(() => expect(props.onDisconnectGoogle).toHaveBeenCalled());
  });

  it('sets a first password with a code to the account email', async () => {
    const onSendPasswordCode = vi.fn().mockResolvedValue();
    const onChangePassword = vi.fn().mockResolvedValue();
    render(<AccountSecuritySheet kind="password" user={{ email: 'a@gmail.com', hasPassword: false, google: google('a@gmail.com') }}
      onClose={vi.fn()} onSendPasswordCode={onSendPasswordCode} onChangePassword={onChangePassword} />);
    press('Send code');
    await screen.findByLabelText('Code');
    type('Code', '123456');
    type('New password', 'Password123!');
    press('Set password');
    await waitFor(() => expect(onChangePassword).toHaveBeenCalledWith('', 'Password123!', '123456'));
  });
});
