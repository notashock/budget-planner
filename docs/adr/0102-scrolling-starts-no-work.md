# 0102: Scrolling starts no work of its own

Status: proposed (asked for by Ashok, 31 Dec 2026 IST). Adds to 0096.

## Decision

- A row that a scroll brings in is simply there. Only rows drawn while the list is at rest fade in (`FadeSlideIn`).
- Fades use `Fade` (`widgets/fade.dart`), not `Opacity`: Flutter's own keeps a layer for each row at opacity 1 too, and Transactions had about 35 of them to put together on every frame.
- Short pages (Accounts, Wealth, Details) keep all their sections alive (`StillScrollView.sections`). In a `ListView` the ones that left the screen were dropped, then loaded from the server, faded in and changed height again on the way back.
- Transactions rows are built as they near the screen. Text styles and number and date formats are made once.
- Web: a growing list adds 30 rows at a time, further ahead and in the background, and draws only the new rows (`GrowingList`). Growing is not an edit, so `MotionList` does not measure for it.

## Left alone

The blur behind the header and the dock. It is part of the look and only a phone can show what it costs.
