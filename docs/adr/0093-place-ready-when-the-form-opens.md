# 0093: The place is ready when the entry form opens, and links to Google Maps

Status: proposed (asked for by Ashok, 26 Dec 2026).

## Context

"Use current location" started only on the tap, so it waited for a GPS fix and
then a name lookup. Coordinates were saved, but nothing showed them.

## Decision

- Opening the form for a new spend or income looks the place up in the background. It never asks for permission: it runs only where location is already allowed. The result is kept for two minutes and fills the Place field only on a tap, because an entry is often logged later and elsewhere.
- Coordinates are saved when the place comes from the current location or from a place used before, tapped or typed. A new typed name has none: attaching the current spot to it could be wrong.
- In an opened transaction, a place with coordinates is a link to Google Maps. Android opens it through a small channel in `MainActivity.kt`, without a new package.
- Bare coordinates are never shown for a place in an opened transaction. A failed lookup still saves them as the name, so the spot is kept, and the opened transaction looks the name up again, showing "View on map" if there is none. Saved entries are not rewritten, and such places are not offered as recent ones. The server no longer remembers a refused lookup as "no name".

## Consequences

- The name lookup can now happen without a tap (the phone's own geocoder, else our server, which asks OpenStreetMap). The privacy text says so.
