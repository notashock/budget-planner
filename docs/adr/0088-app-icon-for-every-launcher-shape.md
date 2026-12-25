# 0088: One app icon for every launcher shape

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Decision

- The icon is a full plate with no border or corner of its own; the launcher cuts the shape. Android gets an adaptive icon (`mipmap-anydpi-v26/ic_launcher.xml`) with a one-colour layer for themed icons; the web app gets a maskable PNG and an opaque Apple touch icon.
- The drawing stays within 204 of the centre on the 512 plate. That is inside both the web's maskable safe zone (205) and Android's (234).
- It is still the balance line over the safety floor. Today's dot is now the app's green.
- It has a slight 3D glass look (Ashok, 25 Dec 2026): a frosted panel over a dark plate with a green glow, a shaded line and a glossy dot. The themed layer stays flat, since Android tints it one colour.
- No blur filters in the SVG: `flutter_svg` doesn't draw them, so shadows are stacked translucent shapes.

## Consequences

- `apps/web/public/icon.svg` is the source. When it changes, `apps/mobile/assets/app_icon.svg`, `drawable/ic_launcher_monochrome.xml`, the `mipmap-*` images and the PNGs in `apps/web/public` change with it.
