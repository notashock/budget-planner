# 0088: One app icon for every launcher shape

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Decision

- The icon is a full plate with no border or corner of its own; the launcher cuts the shape. Android gets an adaptive icon (`mipmap-anydpi-v26/ic_launcher.xml`) with a one-colour layer for themed icons; the web app gets a maskable PNG and an opaque Apple touch icon.
- The drawing stays within 204 of the centre on the 512 plate. That is inside both the web's maskable safe zone (205) and Android's (234).
- It is still the balance line over the safety floor. Today's dot is now the app's green.

## Consequences

- `apps/web/public/icon.svg` is the source. When it changes, `apps/mobile/assets/app_icon.svg`, the two `ic_launcher_*` vectors, the `mipmap-*` PNGs (Android 7) and the PNGs in `apps/web/public` change with it.
