# 0087: Terms, privacy and one start-screen layout

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Decision

- Sign-in, first-run setup and the app lock show the installed app's own icon.
- Sign-in and every setup step share one layout: centred title, one-line subtitle, one button at the bottom.
- The terms and the privacy policy live in `apps/web/src/legal.json`. The Android app ships a copy (`apps/mobile/assets/legal.json`); `legal_test.dart` fails when they differ.
- The web serves them at `/terms` and `/privacy` without signing in, so they can be linked from a store listing.
- "Shows your spending. Not financial advice." is on sign-in, the welcome page, Android's Settings and both documents. It is the one exception to the no-explanations rule.

## Consequences

- When the app starts collecting or sending something new, `legal.json` changes in the same pull request, with its date.
- Signing up accepts the terms; the acceptance is not stored, and existing users are not asked again.
