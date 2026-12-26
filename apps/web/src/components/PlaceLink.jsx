import React, { useEffect, useState } from 'react';
import { MapPinIcon } from './Icons.jsx';
import { isCoordsLabel, mapLink, placeNameAt } from '../utils/places.js';

/**
 * An entry's place, linked to Google Maps when its coordinates were saved. An
 * entry saved with bare coordinates for a name has the name looked up here.
 */
export function PlaceLink({ name, lat, lng }) {
  const nameless = lat != null && isCoordsLabel(name);
  const [found, setFound] = useState(null); // null: still looking

  useEffect(() => {
    if (!nameless) return undefined;
    let gone = false;
    setFound(null);
    placeNameAt(lat, lng).then((n) => { if (!gone) setFound(n); });
    return () => { gone = true; };
  }, [nameless, lat, lng]);

  const url = mapLink(lat, lng);
  if (!url) return name;
  const text = !nameless ? name : found === null ? 'Finding place…' : (found || 'View on map');
  return (
    <a className="tx-details-map" href={url} target="_blank" rel="noopener noreferrer" title="Open in Google Maps">
      <MapPinIcon size={13} />{text}
    </a>
  );
}

/** The Place row of TransactionDetails */
export const placeRow = (tx) => tx?.location && ['Place', <PlaceLink name={tx.location} lat={tx.locationLat} lng={tx.locationLng} />];
