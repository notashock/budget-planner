import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../api.js', () => ({ api: { reversePlace: vi.fn() } }));
import { api } from '../api.js';
import { PlaceField } from '../components/PlaceField.jsx';
import { placePayload } from '../components/UnifiedEntryModal.jsx';
import { recentPlaces } from '../utils/places.js';

function Harness({ recent = [], onValue = () => {} }) {
  const [place, setPlace] = useState({ name: '', lat: null, lng: null });
  return <PlaceField value={place} recent={recent} onChange={(v) => { setPlace(v); onValue(v); }} />;
}

afterEach(() => {
  vi.clearAllMocks();
  delete navigator.geolocation;
});

describe('Place on entries', () => {
  it('recent places are newest first, each once', () => {
    const list = recentPlaces([
      { date: '2026-11-01', location: 'Office canteen' },
      { date: '2026-11-03', location: 'big bazaar', locationLat: 1, locationLng: 2 },
      { date: '2026-11-02', location: 'Big Bazaar' },
      { date: '2026-11-04', location: '' },
      { date: '2026-11-05' }
    ]);
    expect(list.map((p) => p.name)).toEqual(['big bazaar', 'Office canteen']);
    expect(list[0]).toMatchObject({ lat: 1, lng: 2 });
  });

  it('a recent chip fills the place in one tap', () => {
    const onValue = vi.fn();
    render(<Harness recent={[{ name: 'Office canteen', lat: null, lng: null }]} onValue={onValue} />);
    fireEvent.click(screen.getByRole('button', { name: 'Office canteen' }));
    expect(screen.getByPlaceholderText(/shop, area/)).toHaveValue('Office canteen');
  });

  it('"use current location" names the spot from GPS and keeps its coordinates', async () => {
    navigator.geolocation = { getCurrentPosition: (ok) => ok({ coords: { latitude: 12.97, longitude: 77.64 } }) };
    api.reversePlace.mockResolvedValue({ name: 'Cafe, Indiranagar', lat: 12.97, lng: 77.64 });
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use current location' }));
    await waitFor(() => expect(onValue).toHaveBeenCalledWith({ name: 'Cafe, Indiranagar', lat: 12.97, lng: 77.64 }));
    expect(api.reversePlace).toHaveBeenCalledWith(12.97, 77.64);
  });

  it('falls back to coordinates when the lookup fails, and explains a blocked permission', async () => {
    navigator.geolocation = { getCurrentPosition: (ok) => ok({ coords: { latitude: 1.5, longitude: 2.25 } }) };
    api.reversePlace.mockRejectedValue(new Error('offline'));
    const onValue = vi.fn();
    const { unmount } = render(<Harness onValue={onValue} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use current location' }));
    await waitFor(() => expect(onValue).toHaveBeenCalledWith({ name: '1.50000, 2.25000', lat: 1.5, lng: 2.25 }));
    unmount();

    navigator.geolocation = { getCurrentPosition: (_ok, fail) => fail({ code: 1 }) };
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Use current location' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/blocked/);
  });

  it('typing over a GPS name drops the coordinates; an empty place clears it on save', () => {
    expect(placePayload({ name: ' Office ', lat: 1, lng: 2 })).toEqual({ location: 'Office', locationLat: 1, locationLng: 2 });
    expect(placePayload({ name: '  ', lat: 1, lng: 2 })).toEqual({ location: '' });
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    fireEvent.change(screen.getByPlaceholderText(/shop, area/), { target: { value: 'Home' } });
    expect(onValue).toHaveBeenLastCalledWith({ name: 'Home', lat: null, lng: null });
  });
});
