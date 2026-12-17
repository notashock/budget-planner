import { ValidationError } from '../utils/errors.js';

export const MAX_LOCATION_LENGTH = 80;

function coordinate(value, limit, label) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > limit) {
    throw new ValidationError(`${label} must be a number between -${limit} and ${limit}`);
  }
  // 5 decimals is about 1 m, plenty for "where did I spend this"
  return Math.round(n * 1e5) / 1e5;
}

/**
 * The optional place tag on an entry: a short name and, when it came from GPS,
 * its coordinates. Returns only the columns the payload mentions, so an update
 * that leaves `location` out keeps the stored place. An empty name clears it.
 */
export function locationFields(payload = {}) {
  const out = {};
  if (payload.location !== undefined) {
    const name = payload.location === null ? '' : String(payload.location).replace(/\s+/g, ' ').trim();
    if (name.length > MAX_LOCATION_LENGTH) {
      throw new ValidationError(`Place must be ${MAX_LOCATION_LENGTH} characters or fewer`);
    }
    out.location = name || null;
    if (!name) {
      // No place, no coordinates
      out.locationLat = null;
      out.locationLng = null;
      return out;
    }
  }
  if (payload.locationLat !== undefined || payload.locationLng !== undefined) {
    const lat = coordinate(payload.locationLat, 90, 'Latitude');
    const lng = coordinate(payload.locationLng, 180, 'Longitude');
    if ((lat === null) !== (lng === null)) {
      throw new ValidationError('Latitude and longitude go together');
    }
    out.locationLat = lat;
    out.locationLng = lng;
  }
  return out;
}
