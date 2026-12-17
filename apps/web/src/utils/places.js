/**
 * Places used on recent entries, newest first, each once (case-insensitive).
 * Feeds the one-tap chips under the Place field.
 */
export function recentPlaces(transactions = [], limit = 6) {
  const sorted = [...(transactions || [])]
    .filter((tx) => tx && typeof tx.location === 'string' && tx.location.trim())
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
      || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const seen = new Set();
  const out = [];
  for (const tx of sorted) {
    const name = tx.location.trim();
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, lat: tx.locationLat ?? null, lng: tx.locationLng ?? null });
    if (out.length >= limit) break;
  }
  return out;
}

/** "12.97161, 77.59456": the fallback name when a lookup finds nothing */
export function coordsLabel(lat, lng) {
  return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

/** A link that opens the spot in the device's maps app or OpenStreetMap */
export function mapLink(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;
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
