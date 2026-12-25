# 0089: One app icon for every launcher shape

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Decision

- The icon is a full plate with no border or corner of its own; the launcher cuts the shape. Android gets an adaptive icon (`mipmap-anydpi-v26/ic_launcher.xml`) with a one-colour layer for themed icons; the web app gets a maskable PNG and an opaque Apple touch icon.
- It shows what the app is for: a rupee sign (money) standing in a liquid level (how much is left).
- The look is Apple-style liquid glass, flat, in black, white and greys (Ashok, 25 Dec 2026): a clear sign with a bright rim, and the level bent where it is seen through the sign.
- The liquid runs past every edge and the sign stays within 204 of the centre on the 512 plate, so whatever shape the launcher cuts becomes the frame. Tried and dropped: an inner glass panel (a square showed inside every other shape), a green version, and a 3D line with a bead.
- It is the only logo: the web sidebar, loading and error screens show it too, in place of the animated balance line (ADR 0021).
- No blur filters in the SVG: `flutter_svg` doesn't draw them; the glass is made of gradients and translucent shapes.

## Consequences

- `apps/web/public/icon.svg` is the source. When it changes, `apps/mobile/assets/app_icon.svg`, `drawable/ic_launcher_monochrome.xml`, the `mipmap-*` images and the PNGs in `apps/web/public` change with it.
