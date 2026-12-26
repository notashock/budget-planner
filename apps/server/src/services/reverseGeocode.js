import { ValidationError } from '../utils/errors.js';

/**
 * Turns GPS coordinates into a short place name ("Phoenix Mall, Whitefield")
 * with OpenStreetMap's Nominatim. Its usage policy asks for an identifying
 * User-Agent, at most one request a second, and cached results, so lookups
 * are rounded to ~100 m, cached, and spaced out. Only the coordinates are sent.
 */
const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
const USER_AGENT = 'budget-planner/1.0 (+https://github.com/notashock/budget-planner)';
const CACHE_LIMIT = 500;
const MIN_GAP_MS = 1100;
const TIMEOUT_MS = 4000;
// The queue is shared by everyone, so nobody waits behind a long one (or one user's flood)
const MAX_WAIT_MS = 4000;

const cache = new Map();
let nextSlot = 0;

function parseCoordinate(value, limit, label) {
  const n = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(n) || Math.abs(n) > limit) {
    throw new ValidationError(`${label} must be a number between -${limit} and ${limit}`);
  }
  return n;
}

/** The shortest useful name: a shop or building, then the road, then the area. */
export function placeName(result) {
  if (!result || typeof result !== 'object') return null;
  const a = result.address || {};
  const spot = result.name
    || a.amenity || a.shop || a.building || a.tourism || a.leisure || a.office
    || a.road || a.pedestrian;
  const area = a.suburb || a.neighbourhood || a.quarter || a.residential || a.hamlet || a.village || a.town
    || a.city_district || a.city || a.municipality || a.county || a.state_district;
  const parts = [spot, area].filter(Boolean);
  const unique = parts.filter((p, i) => parts.indexOf(p) === i);
  // An address with none of these still has its full text: its two nearest parts say enough
  const name = unique.join(', ').trim()
    || String(result.display_name || '').split(',').map((p) => p.trim()).filter(Boolean).slice(0, 2).join(', ');
  return name ? name.slice(0, 80) : null;
}

/** Waits for this lookup's turn. False when the queue is too long to join. */
async function waitForSlot() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  if (at - now > MAX_WAIT_MS) return false;
  nextSlot = at + MIN_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
  return true;
}

export async function reverseGeocode(latIn, lngIn, { fetchImpl = globalThis.fetch } = {}) {
  const lat = parseCoordinate(latIn, 90, 'Latitude');
  const lng = parseCoordinate(lngIn, 180, 'Longitude');
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (cache.has(key)) return { name: cache.get(key), lat, lng };

  if (!(await waitForSlot())) return { name: null, lat, lng };
  const url = `${ENDPOINT}?format=jsonv2&zoom=18&addressdetails=1&lat=${lat}&lon=${lng}`;
  let name = null;
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    // Refused or busy is not an answer: don't remember it, so the next lookup can succeed
    if (!res.ok) return { name: null, lat, lng };
    name = placeName(await res.json());
  } catch {
    // Offline or slow: the client keeps the coordinates and lets the person type a name
    return { name: null, lat, lng };
  }
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, name);
  return { name, lat, lng };
}

/** Test hook */
export function resetReverseGeocodeCache() {
  cache.clear();
  nextSlot = 0;
}
