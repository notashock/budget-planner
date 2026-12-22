import { afterEach, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { PAGE_SECURITY_HEADERS } from '../src/middleware/defense.js';
import { GeminiAssistantAdapter } from '../src/ai/geminiAdapter.js';

const vercel = JSON.parse(fs.readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8'));

describe('Page security headers', () => {
  it('are the same on the hosted site and on this server', () => {
    const block = vercel.headers.find((h) => h.headers.some(({ key }) => key === 'Content-Security-Policy'));
    expect(Object.fromEntries(block.headers.map(({ key, value }) => [key, value]))).toEqual(PAGE_SECURITY_HEADERS);
  });
});

describe('Gemini requests', () => {
  afterEach(() => vi.restoreAllMocks());
  const answer = (body, ok = true, status = 200) => vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok, status, json: async () => body });
  const reply = (...parts) => ({ candidates: [{ content: { parts } }] });

  it('sends the key in a header, never in the address', async () => {
    const fetchMock = answer(reply({ text: 'thinking', thought: true }, { text: '{"name":"Tea","type":"one-time","priority":0,"amount":2000,"day":4}' }));
    const draft = await new GeminiAssistantAdapter('secret-key', 'some-model').parseText('tea 20');
    expect(draft).toMatchObject({ name: 'Tea', amount: 2000 });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain('/models/some-model:generateContent');
    expect(url).not.toContain('secret-key');
    expect(options.headers['x-goog-api-key']).toBe('secret-key');
  });

  it('logs a refused request without the key and uses the built-in reader', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answer({}, false, 404);
    expect((await new GeminiAssistantAdapter('secret-key').parseText('tea 20')).amount).toBe(2000);
    expect(warn.mock.calls.flat().join(' ')).toContain('404');
    expect(warn.mock.calls.flat().join(' ')).not.toContain('secret-key');
  });
});
