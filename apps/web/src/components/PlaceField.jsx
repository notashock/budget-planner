import React, { useEffect, useState } from 'react';
import { MapPinIcon, XIcon } from './Icons.jsx';
import { currentPlace, prefetchPlace, typedPlace } from '../utils/places.js';

/**
 * Place tag for an entry (required on spends and income): type it, tap a recent place, or use the
 * current location (browser GPS, then a short name from the server).
 *
 * value: { name, lat, lng }  (lat/lng null when typed, unless the name was used before)
 * prefetch: look the location up at once, so that the button answers without a wait
 */
export function PlaceField({ value, onChange, recent = [], required = false, missing = '', prefetch = false }) {
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const name = value?.name || '';

  useEffect(() => {
    if (prefetch) prefetchPlace();
  }, [prefetch]);

  const useCurrent = async () => {
    setError('');
    setLocating(true);
    try {
      onChange(await currentPlace());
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
          // Typing over a GPS name drops its coordinates, unless it is a place used before
          onChange={(e) => onChange(typedPlace(e.target.value, recent))}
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
