import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthScreen } from '../components/AuthScreen.jsx';
import { AccountSecuritySheet } from '../components/AccountSecuritySheet.jsx';
import { YouMenu } from '../components/YouMenu.jsx';

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('Sign-up and reset with an email code', () => {
  const setup = (props = {}) => {
    const handlers = {
      onLogin: vi.fn(),
      onRegister: vi.fn().mockResolvedValue({ codeSent: true }),
      onConfirmRegister: vi.fn().mockResolvedValue(),
      onForgotPassword: vi.fn().mockResolvedValue({ codeSent: true }),
      onResetPassword: vi.fn().mockResolvedValue(),
      ...props
    };
    render(<AuthScreen {...handlers} />);
    return handlers;
  };

  it('asks for the code after sign-up, and sends a new one on request', async () => {
    const h = setup();
    fireEvent.click(screen.getByRole('radio', { name: 'Create account' }));
    type('Email', 'a@example.com');
    type('Password', 'Password123!');
    press('Create account');
    await screen.findByText('Code sent to a@example.com');
    press('Send a new code');
    await waitFor(() => expect(h.onRegister).toHaveBeenCalledTimes(2));
    await screen.findByRole('button', { name: 'Confirm' });
    type('Code', '12 34-56');
    press('Confirm');
    await waitFor(() => expect(h.onConfirmRegister).toHaveBeenCalledWith({ email: 'a@example.com', password: 'Password123!', code: '123456' }));
  });

  it('stays on the form when the server signs up without a code', async () => {
    const h = setup({ onRegister: vi.fn().mockResolvedValue({ user: { id: 'u1' } }) });
    fireEvent.click(screen.getByRole('radio', { name: 'Create account' }));
    type('Email', 'a@example.com');
    type('Password', 'Password123!');
    press('Create account');
    await waitFor(() => expect(h.onRegister).toHaveBeenCalled());
    expect(screen.queryByLabelText('Code')).toBeNull();
  });

  it('resets a password: email, then code and new password; a wrong code is shown', async () => {
    const h = setup({ onResetPassword: vi.fn().mockRejectedValue(new Error('That code is wrong or has expired')) });
    type('Email', 'a@example.com');
    press('Forgot password?');
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    press('Send code');
    await screen.findByLabelText('Code');
    expect(h.onForgotPassword).toHaveBeenCalledWith('a@example.com');
    type('Code', '123456');
    type('New password', 'NewPassword1!');
    press('Set password');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is wrong or has expired');
    expect(h.onResetPassword).toHaveBeenCalledWith({ email: 'a@example.com', password: 'NewPassword1!', code: '123456' });
    press('Back');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });
});

describe('Account security sheet', () => {
  const sheet = (kind, props = {}) => {
    const handlers = {
      onClose: vi.fn(), onChangePassword: vi.fn().mockResolvedValue(), onRequestEmail: vi.fn().mockResolvedValue({ codeSent: true }),
      onConfirmEmail: vi.fn().mockResolvedValue(), ...props
    };
    render(<AccountSecuritySheet kind={kind} user={{ id: 'u1', email: 'old@example.com' }} {...handlers} />);
    return handlers;
  };

  it('changes the password, and stays open when the current one is wrong', async () => {
    const h = sheet('password', { onChangePassword: vi.fn().mockRejectedValueOnce(new Error('Your current password is wrong')).mockResolvedValue() });
    type('Current password', 'wrong');
    type('New password', 'NewPassword1!');
    press('Change password');
    expect(await screen.findByRole('alert')).toHaveTextContent('Your current password is wrong');
    expect(h.onClose).not.toHaveBeenCalled();
    press('Change password');
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(h.onChangePassword).toHaveBeenLastCalledWith('wrong', 'NewPassword1!');
  });

  it('changes the email only after the code', async () => {
    const h = sheet('email');
    type('New email', 'new@example.com');
    type('Password', 'Password123!');
    press('Send code');
    await screen.findByText('Code sent to new@example.com');
    expect(h.onRequestEmail).toHaveBeenCalledWith('new@example.com', 'Password123!');
    expect(h.onConfirmEmail).not.toHaveBeenCalled();
    type('Code', '123456');
    press('Confirm');
    await waitFor(() => expect(h.onConfirmEmail).toHaveBeenCalledWith('123456'));
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
  });

  it('confirms the email the account already has', () => {
    sheet('confirm');
    expect(screen.getByLabelText('Email')).toHaveValue('old@example.com');
    expect(screen.getByLabelText('Email')).toHaveAttribute('readonly');
  });

  it('offers to confirm an email only while it is not confirmed', () => {
    const onOpenAccount = vi.fn();
    const { rerender } = render(<YouMenu user={{ email: 'a@example.com', emailVerified: false }} onOpenAccount={onOpenAccount} />);
    press('Account Settings');
    fireEvent.click(screen.getByText('Confirm email'));
    expect(onOpenAccount).toHaveBeenCalledWith('confirm');
    rerender(<YouMenu user={{ email: 'a@example.com', emailVerified: true }} onOpenAccount={onOpenAccount} />);
    press('Account Settings');
    expect(screen.queryByText('Confirm email')).toBeNull();
    expect(screen.getByText('Change email')).toBeInTheDocument();
    expect(screen.getByText('Change password')).toBeInTheDocument();
  });
});
