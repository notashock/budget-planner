# 0090: Spring motion, few haptics, and transaction cards that open in place

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Context

Rows appeared and vanished at once, a transaction opened in a separate sheet,
and vibration was used in some places and not in others.

## Decision

- Motion uses Android's Material 3 Expressive springs (damping ratio / stiffness): 0.8 / 380 for cards, folds and rows, 0.6 / 800 for small things under the finger. Colour and fading do not bounce.
- One set of pieces per app: `widgets/springs.dart` and `components/motion/`. Web writes the springs out as `linear()` easings, since CSS has none, and a test keeps them equal.
- A transaction opens in its own row, one at a time, on Transactions and on Plan. The day's group keeps its look: rows stay joined, with the same corners and separator lines, open or closed. The Android detail sheet is gone. Today's entries on Plan stay view-only.
- On Transactions, search, Paid / Planned and the month's spending are one card with a line between them. The spending part folds away on Planned. The mark behind the chosen section stretches as it moves: its back edge rides a slower spring (0.8 / 200).
- Haptics mean something: saved or removed, refused, and the point where a swipe will act. Menus, cards, tabs and loading are silent.
- More than 12 rows changing at once is another list (a month, a filter), so it is drawn without motion. The system's reduced motion setting turns all of it off.

## Consequences

- iPhone browsers have no vibration, so web haptics are felt only on Android.
- A new list should use `MotionList` with stable ids, or its rows will jump.
