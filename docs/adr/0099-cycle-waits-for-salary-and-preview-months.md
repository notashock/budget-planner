# ADR 0099: The cycle waits for the salary, and a month that is over shows what happened

## Status

Accepted (asked for by Ashok, 30 Dec 2026). The two-day wait and the payday rule are replaced by ADR 0100.

## Context

A salary cycle ended on its end date. When the salary came a few days late, the month turned into a "Preview" with no month in force, although nothing new had started. Nothing said that the salary was due. A preview month still showed "safe to spend today" on Plan, and Wealth showed today's balance sheet or the goals alone.

## Decision

### The cycle in force stays until the next salary is logged

- The server stretches the end date it serves (`apps/server/src/domain/openCycle.js`). The stored end date never changes, because logging the salary works the next cycle out from it, and reading writes nothing.
- Before the payday, the cycle runs to the day before the predicted payday. Once that is over, it runs to two days from today, so the money left is never all "safe to spend today".
- Every screen and app decides "Current" or "Preview" from the end date, so installed Android versions follow too.
- Uneven income, months without a salary and closed months are not affected. No job ever logs a salary (ADR 0080).

### The next payday is learned from the salaries logged

- `predictPayday` in the engine scores simple rules on the last 12 paydays, the newest counting most: a day of the month, the last day, or either moved off a weekend. The one that was least wrong gives the date.
- It learns only from three salaries on. Before that, it is the day the user set.
- The window to log a salary (5 days either side) is now around the predicted date.
- It is a rule and not a trained model: one person has about 12 paydays a year, and a wrong date has to be explainable.

### A reminder, on both apps

- `month.nextSalary` is `{ expectedDate, opensOn, closesOn, state }` on the cycle in force.
- Plan shows "Salary expected in 3 days", "tomorrow" or "today" with a "Log salary" button, and "Salary not logged yet" after that, until it is logged.
- Android also notifies two days before, on the day and two days after, at the time of the morning summary. Settings has a switch for it. Web has no notifications outside the page.

### A month that is over has its own view

- **Plan** shows what was spent against the month before, where the income went, the categories and a few facts. They take the place of "safe to spend" and "Due soon". The figures are those of Details. The timeline stays.
- **Wealth** shows the net cash the month ended with, its needs, wants and savings, and what took its first balance to its last. `GET /api/v1/wealth/:year/:month` answers this.
- Holdings keep no history, so a past net worth would be a guess. It is not shown.
- "Over" is decided by the end date, as in the month picker, whether or not the month was closed. Only a closed month is read-only.

## Consequences

- The server must be live before an Android release with these screens.
- No database change.
