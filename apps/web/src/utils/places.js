import { api } from '../api.js';

/**
 * Places used on recent entries, newest first, each once (case-insensitive).
 * Feeds the one-tap chips under the Place field, so not the ones that never got a name.
 */
export function recentPlaces(transactions = [], limit = 6) {
  const sorted = [...(transactions || [])]
    .filter((tx) => tx && typeof tx.location === 'string' && tx.location.trim() && !isCoordsLabel(tx.location))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
      || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  // Keeps the order of first use; coordinates may come from an older entry of the same place
  const out = new Map();
  for (const tx of sorted) {
    const name = tx.location.trim();
    const key = name.toLowerCase();
    const had = out.get(key);
    const spot = { lat: tx.locationLat ?? null, lng: tx.locationLng ?? null };
    if (!had) {
      if (out.size < limit) out.set(key, { name, ...spot });
    } else if (had.lat === null) {
      Object.assign(had, spot);
    }
  }
  return [...out.values()];
}

/** A typed name: with the coordinates it had on an earlier entry, if any */
export function typedPlace(name, known = []) {
  const key = name.trim().toLowerCase();
  const same = known.find((p) => p.lat != null && p.name.toLowerCase() === key);
  return { name, lat: same?.lat ?? null, lng: same?.lng ?? null };
}

/** "12.97161, 77.59456": the fallback name when a lookup finds nothing */
export function coordsLabel(lat, lng) {
  return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

/** True for a place that is only its coordinates, saved when a lookup found no name */
export function isCoordsLabel(name) {
  return /^-?\d{1,2}\.\d+\s*,\s*-?\d{1,3}\.\d+$/.test(String(name || '').trim());
}

/** The spot in Google Maps (its app on a phone), or null without coordinates */
export function mapLink(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/** The browser's current position, as a promise. Rejects with a readable message. */
export function currentPosition({ timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null;
    if (!geo) {
      reject(new Error('This browser cannot share your location.'));
      return;
    }
    geo.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => reject(new Error(err?.code === 1
        ? 'Location is blocked for this site. Allow it in the browser, or type the place.'
        : 'Could not get your location. Type the place instead.')),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60000 }
    );
  });
}

/** A short name for the spot from the server, or '' when offline or unknown */
export async function placeNameAt(lat, lng) {
  try {
    return (await api.reversePlace(lat, lng))?.name || '';
  } catch {
    return '';
  }
}

/** Where the device is now, named; by its coordinates when no name is found, so the spot is kept */
async function findPlace() {
  const { lat, lng } = await currentPosition();
  return { name: await placeNameAt(lat, lng) || coordsLabel(lat, lng), lat, lng };
}

// Older than this, the device may be somewhere else by now
const AHEAD_MS = 2 * 60 * 1000;
let ahead = null; // { at, place: Promise<place | null> }

/**
 * Finds the place before it is asked for, for the next currentPlace(). Only where
 * location is already allowed: it never asks, and a failure stays silent.
 */
export function prefetchPlace() {
  if (ahead && Date.now() - ahead.at < AHEAD_MS) return;
  const run = { at: Date.now() };
  ahead = run;
  run.place = (async () => {
    const permission = await navigator.permissions?.query({ name: 'geolocation' });
    return permission?.state === 'granted' ? findPlace() : null;
  })().catch(() => null).then((place) => {
    if (!place && ahead === run) ahead = null;
    return place;
  });
}

/** "Use current location": the place found ahead, else a new lookup. Rejects with a readable message. */
export async function currentPlace() {
  const ready = ahead && Date.now() - ahead.at < AHEAD_MS ? await ahead.place : null;
  return ready || findPlace();
}
