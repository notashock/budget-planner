import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { api } from '../api.js';
import { DetectedSheet } from '../components/DetectedSheet.jsx';
import { YouMenu } from '../components/YouMenu.jsx';

const swiggy = {
  id: 'd1', source: 'gmail', direction: 'debit', amount: 45000, currency: 'INR', bankCode: 'HDFC', last4: '1234', instrument: 'account',
  counterparty: 'SWIGGY', txnDate: '2026-12-25', accountId: 'hdfc', suggestedCategory: 'Food', snippet: 'Rs.450.00 has been debited from account 1234 to VPA swiggy@ybl'
};
const abroad = { ...swiggy, id: 'd2', currency: 'USD', amount: 2000, counterparty: 'OPENAI', accountId: null, suggestedCategory: undefined };
const on = { available: true, connected: true, email: 'me@gmail.com', needsReconnect: false };

describe('Detected transactions on the web', () => {
  let inbox;
  const mock = (name, value) => vi.spyOn(api, name).mockImplementation(async (...args) => (typeof value === 'function' ? value(...args) : value));

  beforeEach(() => {
    inbox = [swiggy];
    mock('getDetections', () => ({ detections: inbox }));
    mock('getGmail', on);
    mock('syncGmail', { ...on, added: 0 });
    mock('confirmDetection', {});
    mock('ignoreDetection', {});
  });
  afterEach(() => vi.restoreAllMocks());

  const open = async () => {
    const handlers = { onLogged: vi.fn(), onNotice: vi.fn(), onClose: vi.fn() };
    render(
      <DetectedSheet isOpen bankAccounts={[{ id: 'hdfc', name: 'HDFC', accountNumberMasked: 'XXXX1234' }, { id: 'sbi', name: 'SBI' }]} {...handlers} />
    );
    await screen.findByText('SWIGGY');
    return handlers;
  };
  const place = (name) => fireEvent.change(document.getElementById('entry-place'), { target: { value: name } });
  const log = () => fireEvent.click(screen.getByRole('button', { name: 'Log' }));

  it('shows the message and logs only after Log is pressed', async () => {
    const h = await open();
    fireEvent.click(screen.getByText('SWIGGY'));
    expect(screen.getByText(/Rs\.450\.00 has been debited/)).toBeTruthy();
    expect(api.confirmDetection).not.toHaveBeenCalled();
    log();
    await screen.findByRole('alert'); // every spend carries a place
    expect(api.confirmDetection).not.toHaveBeenCalled();
    place('Home');
    log();
    await waitFor(() => expect(api.confirmDetection).toHaveBeenCalledWith('d1', expect.objectContaining({
      as: 'spend', amount: 45000, accountId: 'hdfc', category: 'Food', date: '2026-12-25', name: 'SWIGGY', location: 'Home'
    })));
    await screen.findByText('All caught up');
    expect(h.onLogged).toHaveBeenCalledTimes(1);
  });

  it('starts from what was learned about the payee', async () => {
    inbox = [swiggy, { ...swiggy, id: 'd3', counterparty: 'RAVI TEA STALL 99', suggestedNote: 'Evening tea', suggestedKind: 'spend', suggestedCategory: 'Coffee', accountId: null, suggestedAccountId: 'sbi' }];
    await open();
    fireEvent.click(screen.getByText('Evening tea'));
    place('Home');
    log();
    await waitFor(() => expect(api.confirmDetection).toHaveBeenCalledWith('d3', expect.objectContaining({
      as: 'spend', accountId: 'sbi', category: 'Coffee', name: 'Evening tea'
    })));
  });

  it('ignores one without touching the budget', async () => {
    const h = await open();
    fireEvent.click(screen.getByText('SWIGGY'));
    fireEvent.click(screen.getByRole('button', { name: 'Ignore' }));
    await waitFor(() => expect(api.ignoreDetection).toHaveBeenCalledWith('d1'));
    await screen.findByText('All caught up');
    expect(h.onLogged).not.toHaveBeenCalled();
  });

  it('drops one that was answered on the phone meanwhile', async () => {
    mock('ignoreDetection', () => { throw Object.assign(new Error('x'), { code: 'DETECTION_ALREADY_ANSWERED' }); });
    const h = await open();
    fireEvent.click(screen.getByText('SWIGGY'));
    fireEvent.click(screen.getByRole('button', { name: 'Ignore' }));
    await waitFor(() => expect(h.onNotice).toHaveBeenCalledWith('Already answered'));
  });

  it('asks for the rupee amount and the account when the message does not say', async () => {
    inbox = [swiggy, abroad];
    await open();
    fireEvent.click(screen.getByText('OPENAI'));
    log();
    expect((await screen.findByRole('alert')).textContent).toMatch(/rupees/);
    fireEvent.change(screen.getByLabelText('USD 20.00 in ₹'), { target: { value: '1700' } });
    log();
    expect((await screen.findByRole('alert')).textContent).toMatch(/account/);
  });

  it('adds what new mail brought', async () => {
    mock('syncGmail', () => { inbox = [swiggy, abroad]; return { ...on, added: 1 }; });
    await open();
    await screen.findByText('OPENAI');
  });

  it('disconnects, and then offers to connect', async () => {
    mock('disconnectGmail', { available: true, connected: false });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await screen.findByRole('button', { name: 'Connect' });
  });

  it('offers to reconnect when Google refused, and does not check mail', async () => {
    mock('getGmail', { ...on, needsReconnect: true });
    await open();
    await screen.findByRole('button', { name: 'Reconnect' });
    expect(api.syncGmail).not.toHaveBeenCalled();
  });

  it('hides Gmail on a server without it', async () => {
    mock('getGmail', { available: false, connected: false });
    await open();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
  });

  it('opens from the You menu', () => {
    const onOpenDetected = vi.fn();
    render(<YouMenu user={{ name: 'T' }} currentMonth={{ year: 2026, month: 12 }} onOpenDetected={onOpenDetected} />);
    fireEvent.click(screen.getByRole('button', { name: 'Account Settings' }));
    fireEvent.click(screen.getByText('Detected transactions'));
    expect(onOpenDetected).toHaveBeenCalled();
  });
});
