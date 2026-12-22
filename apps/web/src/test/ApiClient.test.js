import { describe, it, expect, vi, afterEach } from 'vitest';
import { api, setUnauthorizedHandler } from '../api.js';

const ok = (data) => ({ ok: true, status: 200, json: async () => ({ status: 'success', data }) });

describe('api client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(null);
    api.clearCache();
  });

  it('tries a read once more after a dropped connection', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok([{ year: 2026, month: 12 }]));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.getMonths()).resolves.toEqual([{ year: 2026, month: 12 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never resends a write, and names a dropped connection', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.createTransfer({ amount: 100 })).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a request with no answer in time as TIMEOUT, without a retry', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const fetchMock = vi.fn().mockRejectedValue(timeout);
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.getSettings()).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives every request a timeout signal unless the caller passes its own', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({}));
    vi.stubGlobal('fetch', fetchMock);

    await api.getSettings();
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('reports a 401 on a signed-in call so the app can go back to sign-in', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'Authentication required' }) }));

    await expect(api.getMonths()).rejects.toMatchObject({ status: 401 });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('leaves a wrong password on the sign-in form to the form', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid email or password' } }) }));

    await expect(api.login('a@test', 'nope')).rejects.toThrow('Invalid email or password');
    expect(handler).not.toHaveBeenCalled();
  });

  it('a read after a save asks the server again, even while an older read is running', async () => {
    let answerOldRead;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { answerOldRead = () => resolve(ok(['old'])); }))
      .mockResolvedValueOnce(ok({ id: 'x' }))
      .mockResolvedValueOnce(ok(['old', 'new']));
    vi.stubGlobal('fetch', fetchMock);

    const oldRead = api.getMonths();
    await api.createTransfer({ amount: 100 });
    await expect(api.getMonths()).resolves.toEqual(['old', 'new']);

    // The old answer arriving last must not be kept for later reads
    answerOldRead();
    await oldRead;
    await expect(api.getMonths()).resolves.toEqual(['old', 'new']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
