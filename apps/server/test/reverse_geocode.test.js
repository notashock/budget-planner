import { describe, it, expect, beforeEach, vi } from 'vitest';
import { placeName, reverseGeocode, resetReverseGeocodeCache } from '../src/services/reverseGeocode.js';

describe('reverse geocode', () => {
  beforeEach(() => resetReverseGeocodeCache());

  it('names a place by its spot and area', () => {
    expect(placeName({ name: 'Phoenix Marketcity', address: { suburb: 'Whitefield', city: 'Bengaluru' } }))
      .toBe('Phoenix Marketcity, Whitefield');
    expect(placeName({ name: '', address: { road: 'MG Road', city: 'Bengaluru' } })).toBe('MG Road, Bengaluru');
    expect(placeName({ name: '', address: { county: 'Hoskote' } })).toBe('Hoskote');
    expect(placeName({ address: {}, display_name: 'Plot 4, Layout Road, Karnataka, India' })).toBe('Plot 4, Layout Road');
    expect(placeName({ address: {} })).toBeNull();
    expect(placeName(null)).toBeNull();
  });

  it('asks once per ~100 m, with an identifying User-Agent', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ name: 'Cafe', address: { suburb: 'Indiranagar' } }) }));
    const a = await reverseGeocode('12.97161', '77.64081', { fetchImpl });
    const b = await reverseGeocode(12.97163, 77.64079, { fetchImpl });
    expect(a.name).toBe('Cafe, Indiranagar');
    expect(b.name).toBe('Cafe, Indiranagar');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain('nominatim.openstreetmap.org/reverse');
    expect(init.headers['User-Agent']).toMatch(/budget-planner/);
  });

  it('returns the coordinates with no name when the lookup fails', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('offline'); });
    expect(await reverseGeocode(1, 2, { fetchImpl })).toEqual({ name: null, lat: 1, lng: 2 });
  });

  it('asks again after a refusal instead of remembering it', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ name: 'Cafe', address: {} }) });
    expect((await reverseGeocode(3, 4, { fetchImpl })).name).toBeNull();
    expect((await reverseGeocode(3, 4, { fetchImpl })).name).toBe('Cafe');
  });

  it('rejects coordinates out of range', async () => {
    await expect(reverseGeocode(91, 0)).rejects.toThrow(/Latitude/);
    await expect(reverseGeocode(0, 'x')).rejects.toThrow(/Longitude/);
  });
});
