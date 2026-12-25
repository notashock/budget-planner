# 0088: Black and white by default, with accents to pick

Status: proposed (asked for by Ashok, 25 Dec 2026). Replaces green as the default accent.

## Decision

- The default accent is black on light and white on dark. Green, blue, purple, pink and the device's own colour can be picked in Settings (Android) and the You menu (web).
- The colours live under `accent` in `packages/tokens/tokens.json`; `npm run tokens` writes them for both apps. Red, amber and orange are left out because they mean a warning.
- Only the accent changes. Good, bad and warning colours stay as they are.
- In black and white, Details draws money in and bills as greys, since the accent is then the same as the ink.

## Consequences

- The choice is kept on each device, like the theme. Someone on the old green default moves to black and white; device colours stay on for whoever had them on.
- A new accent needs an entry in `tokens.json`, `utils/accents.js` and `AppAccent`; tests fail when they differ or when text on it is hard to read.
