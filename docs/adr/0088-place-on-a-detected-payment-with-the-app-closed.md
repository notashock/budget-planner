# 0088: The place on a detected payment, with the app closed

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Context

A bank SMS wakes the app, but the place came only from Android's last known fix.
Since Android 10 that is empty in the background unless location is allowed
"all the time", which the app never asked for. So an SMS that came in with the
app closed got no place.

## Decision

- No always-running service. The SMS still wakes the app, and only a message read as a payment starts a location lookup.
- The prompt shows first. The lookup then has up to 8 seconds (Android gives a broadcast about 10), asking every provider at once.
- A last known fix is used without waiting only when its accuracy plus the walking distance since it was taken is within 150 m.
- The alert waits in the phone's queue as `locating` until the lookup ends, then is sent. A backstop send covers Android killing the app in between.
- Settings > Bank SMS asks for "Allow all the time" and for running in the background, until both are given. Both permissions are in the `sms` build only.

## Consequences

- Without "Allow all the time", a payment detected with the app closed still has no place and the app asks for one.
- A phone maker's own battery saver or autostart setting can still stop the SMS from waking the app; the catch-up scan finds it later, without a place if more than 15 minutes have passed. On Xiaomi, Redmi and POCO phones the Bank SMS screen asks for Autostart while it is off and opens the maker's page.
- A Play release with SMS would need Google's background location declaration.
