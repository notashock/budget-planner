import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('../api.js', () => ({
  api: {
    getProfile: vi.fn(), getPersonFunds: vi.fn(), saveProfile: vi.fn(), deleteProfile: vi.fn(),
    follow: vi.fn(), acceptFollow: vi.fn(), endFollow: vi.fn(), setFollowRecords: vi.fn()
  }
}));
import { api } from '../api.js';
import { ProfileSheet } from '../components/ProfileSheet.jsx';
import { YouMenu } from '../components/YouMenu.jsx';
import { ConfirmProvider } from '../components/ui/ConfirmDialog.jsx';

const me = { name: 'Asha', handle: 'asha' };
const page = (over = {}) => ({ profile: me, following: [], followers: [], ...over });
const show = async (data) => {
  api.getProfile.mockResolvedValue(data);
  render(<ConfirmProvider><ProfileSheet isOpen onClose={vi.fn()} /></ConfirmProvider>);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
};
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('Profile and following', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getPersonFunds.mockResolvedValue({
      funds: [
        { id: 'p1', personName: 'Ravi K', direction: 'lent', outstanding: 200000, status: 'open' },
        { id: 'p2', personName: 'Meena', direction: 'held', outstanding: 50050, status: 'open' },
        { id: 'p3', personName: 'Old', direction: 'lent', outstanding: 0, status: 'settled' }
      ]
    });
  });

  it('starts with creating a profile, and keeps what was typed when the username is taken', async () => {
    await show({ profile: null, following: [], followers: [] });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'asha' } });
    api.saveProfile.mockRejectedValueOnce(new Error('That username is taken'));
    press('Create profile');
    expect(await screen.findByRole('alert')).toHaveTextContent('That username is taken');
    expect(screen.getByLabelText('Name')).toHaveValue('Asha');

    api.saveProfile.mockResolvedValueOnce(page());
    press('Create profile');
    expect(await screen.findByText('@asha')).toBeInTheDocument();
    expect(api.saveProfile).toHaveBeenLastCalledWith({ name: 'Asha', handle: 'asha' });
  });

  it('shows only the money between the two of you', async () => {
    await show(page({
      following: [
        { id: 'f1', status: 'accepted', name: 'Ravi', handle: 'ravi', money: { owedToYou: 50050, owedByYou: 200000 } },
        { id: 'f2', status: 'pending', name: 'Meena', handle: 'meena', money: null },
        { id: 'f3', status: 'accepted', name: 'Kiran', handle: 'kiran', money: { owedToYou: 0, owedByYou: 0 } }
      ]
    }));
    expect(screen.getByText('Owes you')).toHaveTextContent('Owes you ₹500.50');
    expect(screen.getByText('You owe')).toHaveTextContent('You owe ₹2,000');
    expect(screen.getByText('Requested · @meena')).toBeInTheDocument();
    expect(screen.getByText('Settled')).toBeInTheDocument();
  });

  it('accepting a request opens the records that can be shown to them', async () => {
    const asked = { id: 'f1', status: 'pending', name: 'Ravi', handle: 'ravi', personFundIds: [] };
    await show(page({ followers: [asked, { id: 'f2', status: 'accepted', name: 'Meena', handle: 'meena', personFundIds: ['p2'] }] }));
    api.acceptFollow.mockResolvedValue(page({
      followers: [{ ...asked, status: 'accepted' }, { id: 'f2', status: 'accepted', name: 'Meena', handle: 'meena', personFundIds: ['p2'] }]
    }));
    press('Accept Ravi');
    const records = await screen.findByRole('group', { name: 'Shown to Ravi' });
    // Not Meena's record, nor a settled one
    expect(within(records).getAllByRole('switch')).toHaveLength(1);
    const ravis = within(records).getByRole('switch', { name: 'Ravi K, owes you ₹2,000' });
    expect(ravis).toHaveAttribute('aria-checked', 'false');

    api.setFollowRecords.mockResolvedValue(page({ followers: [{ ...asked, status: 'accepted', personFundIds: ['p1'] }] }));
    fireEvent.click(ravis);
    await waitFor(() => expect(api.setFollowRecords).toHaveBeenCalledWith('f1', ['p1']));
    await waitFor(() => expect(screen.getByRole('switch', { name: /Ravi K/ })).toHaveAttribute('aria-checked', 'true'));
  });

  it('asks before removing a follower, and says why a follow failed', async () => {
    await show(page({ followers: [{ id: 'f1', status: 'accepted', name: 'Ravi', handle: 'ravi', personFundIds: [] }] }));
    fireEvent.click(screen.getByText('Ravi'));
    press('Remove');
    expect(api.endFollow).not.toHaveBeenCalled();
    const dialog = (await screen.findByText('Remove Ravi?')).closest('[role="dialog"], [role="alertdialog"]');
    api.endFollow.mockResolvedValue(page());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.endFollow).toHaveBeenCalledWith('f1'));

    api.follow.mockRejectedValue(new Error('No one has that username'));
    fireEvent.change(screen.getByLabelText('Username to follow'), { target: { value: '@nobody' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Follow' })).toBeEnabled());
    press('Follow');
    expect(await screen.findByRole('alert')).toHaveTextContent('No one has that username');
    expect(screen.getByLabelText('Username to follow')).toHaveValue('@nobody');
  });

  it('the You menu names the profile and counts new requests', async () => {
    const onOpenProfile = vi.fn();
    const loadProfile = vi.fn().mockResolvedValue(page({ followers: [{ id: 'f1', status: 'pending', name: 'Ravi', handle: 'ravi', personFundIds: [] }] }));
    render(<YouMenu user={{ id: 'u1', email: 'a@example.com' }} onOpenProfile={onOpenProfile} loadProfile={loadProfile} />);
    expect(loadProfile).not.toHaveBeenCalled();
    press('Account Settings');
    expect(await screen.findByText('1 new')).toBeInTheDocument();
    expect(screen.getByText('Asha')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Profile'));
    expect(onOpenProfile).toHaveBeenCalled();
  });
});
