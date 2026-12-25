# 0086: Details shows what was really saved

Status: proposed (asked for by Ashok, 25 Dec 2026). Changes how ADR 0084 shows savings in Details; the minimum balance itself and how it grows stay the same.

## Decision

- "Saved" in Details is net worth now less net worth at the last month's closing. A finished month uses its own closing. The first month counts from the opening balance, and a year is the sum of its months.
- Card spending that is not billed yet is not in net worth (ADR 0083), so it lowers savings when its bill comes.
- A running month also has a projection for its end: saved so far, plus what is still planned in the month, less everyday spending at the average of the last 30 days for the days left, less unbilled card spending whose bill comes before the end.

## Consequences

- `GET /reports/breakdown` has `savedFrom` (the close: `key`, `balance`) and `projectedSaved`, and `comparison.saved` is measured against that close.
- Investing lowers net worth here, because the app does not follow what investments are worth, so it is not counted as saved.
