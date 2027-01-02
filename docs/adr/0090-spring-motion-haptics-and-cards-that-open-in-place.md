# 0090: Spring motion, few haptics, and transaction cards that open in place

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Context

Rows appeared and vanished at once, a transaction opened in a separate sheet,
and vibration was used in some places and not in others.

## Decision

- Motion rides springs damped just short of critical (damping ratio / stiffness): 0.9 / 300 for cards, folds and rows, 0.9 / 700 for small things under the finger, 1 / 400 for things that go away. They set off softly and slow into place without a bounce. Android's Material 3 Expressive springs (0.8 / 380 and 0.6 / 800) were tried first and felt too hard.
- Opening and closing use the same pace, and nothing pops in from much smaller than its size.
- One set of pieces per app: `widgets/springs.dart` and `components/motion/`. Web writes the springs out as `linear()` easings, since CSS has none, and a test keeps them equal.
- A transaction opens in its own row, one at a time, on Transactions and on Plan. The day's group keeps its look: rows stay joined, with the same corners and separator lines, open or closed. The Android detail sheet is gone. Today's entries on Plan stay view-only. A closed row leaves out the time, category and place, which are inside. On Plan it shows only the name, the amount, and the account with what it holds after the entry; card spending shows what is unbilled on that card now (`cards[].unbilled`), and a transfer names both accounts.
- Rows on Transactions have no menu: everything that can be done to an entry is in its opened card, with Move to Held & Lent between Edit and Delete. These are small round icon buttons at the right; the name is on a long press or hover, and for screen readers. A planned row keeps its tick and ✕, except the salary, which is only called off from its card.
- On Transactions, search, Paid / Planned and the month's spending are one card with a line between them. The spending part folds away on Planned. The mark behind the chosen section stretches as it moves: its back edge rides a slower spring (0.9 / 160).
- While searching on Transactions, from the tap on the box until it is empty and left, that card stays at the top and its spending line folds away, so the results have the room. On a phone's web page the title scrolls away too. New words start again at the first result.
- The floating + is away while something is viewed: scrolling down, an open entry or account, or a search. It returns on scrolling up (not during a search), on closing, and on another tab.
- Haptics mean something: saved or removed, refused, and the point where a swipe will act. Menus, cards, tabs and loading are silent. (0096 adds a tick for a choice made in a form or a switcher; 0113 a light tick for every press.)
- More than 12 rows changing at once is another list (a month, a filter), so it is drawn without motion. The system's reduced motion setting turns all of it off.

## Consequences

- iPhone browsers have no vibration, so web haptics are felt only on Android.
- A new list should use `MotionList` with stable ids, or its rows will jump.
