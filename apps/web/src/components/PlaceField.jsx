import React, { useState } from 'react';
import { MapPinIcon, XIcon } from './Icons.jsx';
import { api } from '../api.js';
import { coordsLabel, currentPosition } from '../utils/places.js';

/**
 * Place tag for an entry (required on spends and income): type it, tap a recent place, or use the
 * current location (browser GPS, then a short name from the server).
 *
 * value: { name, lat, lng }  (lat/lng null when typed)
 */
export function PlaceField({ value, onChange, recent = [], required = false, missing = '' }) {
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const name = value?.name || '';

  const useCurrent = async () => {
    setError('');
    setLocating(true);
    try {
      const { lat, lng } = await currentPosition();
      let label = '';
      try {
        const res = await api.reversePlace(lat, lng);
        label = res?.name || '';
      } catch {
        // Offline or the lookup failed: keep the spot, name it by its coordinates
      }
      onChange({ name: label || coordsLabel(lat, lng), lat, lng });
    } catch (err) {
      setError(err?.message || 'Could not get your location.');
    } finally {
      setLocating(false);
    }
  };

  const chips = recent.filter((p) => p.name.toLowerCase() !== name.trim().toLowerCase()).slice(0, 5);

  return (
    <div className="place-field" data-testid="place-field">
      <div className="place-field-input-row">
        <input
          autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
          id="entry-place"
          type="text"
          className="sheet-row-input"
          placeholder={required ? 'Required: shop, area or Online' : 'Optional: shop, area…'}
          aria-required={required}
          aria-invalid={Boolean(missing) || undefined}
          maxLength={80}
          value={name}
          // Typing over a GPS name drops its coordinates: they would no longer match
          onChange={(e) => onChange({ name: e.target.value, lat: null, lng: null })}
        />
        {name && (
          <button type="button" className="place-field-clear" aria-label="Clear place" onClick={() => onChange({ name: '', lat: null, lng: null })}>
            <XIcon size={13} />
          </button>
        )}
        <button
          type="button"
          className={`place-field-locate ${value?.lat != null ? 'is-on' : ''}`}
          aria-label="Use current location"
          title="Use current location"
          onClick={useCurrent}
          disabled={locating}
        >
          <MapPinIcon size={15} className={locating ? 'sparkle-spin-icon' : ''} />
        </button>
      </div>
      {missing && !error && <div className="place-field-error" role="alert">{missing}</div>}
      {chips.length > 0 && (
        <div className="entry-pill-strip place-field-recent" aria-label="Recent places">
          {chips.map((p) => (
            <button
              key={p.name}
              type="button"
              className="entry-choice-pill is-quiet"
              onClick={() => { setError(''); onChange({ name: p.name, lat: p.lat, lng: p.lng }); }}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      {error && <div className="place-field-error" role="alert">{error}</div>}
    </div>
  );
}
