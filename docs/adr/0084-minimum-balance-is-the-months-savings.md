# 0084: The minimum balance is the month's savings, and grows when the salary is logged

Status: proposed (asked for by Ashok, 25 Dec 2026). ADR 0104 replaces the whole ₹1,000s with a gap. ADR 0086 changes what Details shows as "Saved".

## Decision

- A month's minimum balance (`months.safetyFloor`) is that month's savings. Details shows it as "Saved" for the month, and a year shows its latest month's. A user who has no minimum balance, and Details filtered to one account, keep income less spending.
- Logging a salary raises it by what the cycle before left over, in whole ₹1,000s. The rest stays free to spend.
  - left over = closing cash − minimum balance − held for others − billed and unpaid on cards − unpaid Fixed plans − this month's goal share
  - It never goes down by itself.
- Nothing else raises it: not the daily job, a rollover or a month added by hand. Those carry the previous month's figure on, before the settings default.
- `GET /periods/salary-window` returns the figure as `minimumBalance` while the salary can be logged. The salary forms show it in the "Minimum balance" field, where the user can change it. A changed figure is used as it is.
- The unbilled card notice (ADR 0083) can suggest the minimum balance too, after free money and goal savings. It is only a suggestion: nothing is moved and no figure is lowered.

## Example

Minimum ₹10,000, and the cycle closes with ₹14,700. Logging the salary sets the new month's minimum to ₹14,000, and ₹700 is free to spend.

## Consequences

- `PATCH /periods/:year/:month` gets the whole salary form, including a minimum balance nobody touched. An unchanged one is raised, unless `isSafetyFloorChosen` says that the user typed it. An older Android app is raised too, without showing the figure first.
- The user's very first salary raises nothing: there is no cycle before it.
