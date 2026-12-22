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

  describe('Idempotency-Key on new records', () => {
    const keyOf = (fetchMock, call) => fetchMock.mock.calls[call][1].headers['Idempotency-Key'];
    const fail = (status, code) => ({ ok: false, status, json: async () => ({ error: { code, message: code } }) });

    it('repeats the key when the first try got no answer, so the entry is saved once', async () => {
      const fetchMock = vi.fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(fail(504, 'GATEWAY_TIMEOUT'))
        .mockResolvedValue(ok({ id: 't1' }));
      vi.stubGlobal('fetch', fetchMock);
      const entry = { name: 'Tea', amount: 2000 };

      await expect(api.createGlobalTransaction(entry)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
      await expect(api.createGlobalTransaction(entry)).rejects.toMatchObject({ status: 504 });
      await expect(api.createGlobalTransaction(entry)).resolves.toEqual({ id: 't1' });
      expect(keyOf(fetchMock, 0)).toBeTruthy();
      expect(keyOf(fetchMock, 1)).toBe(keyOf(fetchMock, 0));
      expect(keyOf(fetchMock, 2)).toBe(keyOf(fetchMock, 0));

      // Saved now: the same entry again is a second one
      await api.createGlobalTransaction(entry);
      expect(keyOf(fetchMock, 3)).not.toBe(keyOf(fetchMock, 0));
    });

    it('uses a new key for a different entry, and after the server refused one', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(fail(400, 'VALIDATION_ERROR'))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValue(ok({}));
      vi.stubGlobal('fetch', fetchMock);

      await api.createGlobalTransaction({ amount: 1 }).catch(() => {});
      await api.createGlobalTransaction({ amount: 1 }).catch(() => {});
      await api.createGlobalTransaction({ amount: 2 });
      expect(new Set([0, 1, 2].map((i) => keyOf(fetchMock, i))).size).toBe(3);
      await api.createGlobalTransaction({ amount: 1 }); // ends the kept key
    });

    it('waits for a first try that is still being saved', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(fail(409, 'IDEMPOTENCY_IN_PROGRESS'))
        .mockResolvedValueOnce(ok({ id: 't2' }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(api.createGlobalTransaction({ amount: 3 })).resolves.toEqual({ id: 't2' });
      expect(keyOf(fetchMock, 1)).toBe(keyOf(fetchMock, 0));
    });

    it('is not sent on reads or edits', async () => {
      const fetchMock = vi.fn().mockResolvedValue(ok({}));
      vi.stubGlobal('fetch', fetchMock);

      await api.getMonths();
      await api.updateTransaction('t1', { amount: 5 });
      expect([keyOf(fetchMock, 0), keyOf(fetchMock, 1)]).toEqual([undefined, undefined]);
    });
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
