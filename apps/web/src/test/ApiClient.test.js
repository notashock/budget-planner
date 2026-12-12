import { describe, it, expect, vi, afterEach } from 'vitest';
import { api } from '../api.js';

const ok = (data) => ({ ok: true, status: 200, json: async () => ({ status: 'success', data }) });

describe('api client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
});
