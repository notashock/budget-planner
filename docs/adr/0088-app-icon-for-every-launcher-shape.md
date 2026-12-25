# 0088: One app icon for every launcher shape

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Decision

- The icon is a full plate with no border or corner of its own; the launcher cuts the shape. Android gets an adaptive icon (`mipmap-anydpi-v26/ic_launcher.xml`) with a one-colour layer for themed icons; the web app gets a maskable PNG and an opaque Apple touch icon.
- Nothing in the icon has an outline of its own. The balance line and the glass under it run past every edge, and today's dot sits dead centre, so whatever shape the launcher cuts becomes the frame. An inner panel was tried and dropped: a rounded square showed inside every other shape (Ashok, 25 Dec 2026).
- It has a slight 3D glass look (Ashok, 25 Dec 2026): two sheets of clear glass, a shaded line and a glossy dot on a dark plate, in black, white and greys only. A green version was tried first. The themed layer stays flat, since Android tints it one colour.
- No blur filters in the SVG: `flutter_svg` doesn't draw them, so shadows are stacked translucent shapes.

## Consequences

- `apps/web/public/icon.svg` is the source. When it changes, `apps/mobile/assets/app_icon.svg`, `drawable/ic_launcher_monochrome.xml`, the `mipmap-*` images and the PNGs in `apps/web/public` change with it.
