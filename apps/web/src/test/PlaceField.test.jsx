import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { useState } from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../api.js', () => ({ api: { reversePlace: vi.fn() } }));
import { api } from '../api.js';
import { PlaceField } from '../components/PlaceField.jsx';
import { placePayload } from '../components/UnifiedEntryModal.jsx';
import { TransactionDetails } from '../components/TransactionDetails.jsx';
import { placeRow } from '../components/PlaceLink.jsx';
import { recentPlaces } from '../utils/places.js';

function Harness({ recent = [], onValue = () => {}, prefetch = false }) {
  const [place, setPlace] = useState({ name: '', lat: null, lng: null });
  return <PlaceField value={place} recent={recent} prefetch={prefetch} onChange={(v) => { setPlace(v); onValue(v); }} />;
}

afterEach(() => {
  vi.clearAllMocks();
  delete navigator.geolocation;
  delete navigator.permissions;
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

  it('a place used before keeps its coordinates, tapped or typed', () => {
    const known = recentPlaces([
      { date: '2026-11-03', location: 'Big Bazaar' },
      { date: '2026-11-01', location: 'big bazaar', locationLat: 1, locationLng: 2 }
    ]);
    expect(known).toEqual([{ name: 'Big Bazaar', lat: 1, lng: 2 }]);
    const onValue = vi.fn();
    render(<Harness recent={known} onValue={onValue} />);
    fireEvent.change(screen.getByPlaceholderText(/shop, area/), { target: { value: 'big bazaar' } });
    expect(onValue).toHaveBeenLastCalledWith({ name: 'big bazaar', lat: 1, lng: 2 });
  });

  it('looks the place up on opening only when location is already allowed, and fills it only on a tap', async () => {
    const getCurrentPosition = vi.fn((ok) => ok({ coords: { latitude: 12.97, longitude: 77.64 } }));
    navigator.geolocation = { getCurrentPosition };
    api.reversePlace.mockResolvedValue({ name: 'Cafe' });

    navigator.permissions = { query: vi.fn().mockResolvedValue({ state: 'prompt' }) };
    const { unmount } = render(<Harness prefetch />);
    await act(async () => {});
    expect(navigator.permissions.query).toHaveBeenCalled();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    unmount();

    navigator.permissions = { query: vi.fn().mockResolvedValue({ state: 'granted' }) };
    const onValue = vi.fn();
    render(<Harness prefetch onValue={onValue} />);
    await waitFor(() => expect(api.reversePlace).toHaveBeenCalledTimes(1));
    expect(onValue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use current location' }));
    await waitFor(() => expect(onValue).toHaveBeenCalledWith({ name: 'Cafe', lat: 12.97, lng: 77.64 }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it('a place with coordinates links to Google Maps; one without is plain text', () => {
    render(<TransactionDetails rows={[placeRow({ location: 'Cafe', locationLat: 12.97, locationLng: 77.64 })]} />);
    expect(screen.getByRole('link', { name: 'Cafe' })).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=12.97,77.64');
    expect(api.reversePlace).not.toHaveBeenCalled();
    render(<TransactionDetails rows={[placeRow({ location: 'Online' })]} />);
    expect(screen.getByText('Online')).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('an entry saved with bare coordinates shows the name of the spot', async () => {
    const tx = { location: '12.97161, 77.59456', locationLat: 12.97161, locationLng: 77.59456 };
    api.reversePlace.mockResolvedValueOnce({ name: 'Cubbon Park, Bengaluru' });
    const { unmount } = render(<TransactionDetails rows={[placeRow(tx)]} />);
    expect(screen.queryByText(tx.location)).toBeNull();
    expect(await screen.findByRole('link', { name: 'Cubbon Park, Bengaluru' })).toBeInTheDocument();
    unmount();

    api.reversePlace.mockResolvedValueOnce({ name: null });
    render(<TransactionDetails rows={[placeRow(tx)]} />);
    expect(await screen.findByRole('link', { name: 'View on map' })).toBeInTheDocument();
    expect(recentPlaces([{ date: '2026-11-01', ...tx }])).toEqual([]);
  });
});
