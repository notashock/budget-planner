# ADR 0100: Every figure runs from the salary logged to the next one, whose date a model learns

## Status

Accepted (asked for by Ashok, 30 Dec 2026). Replaces the two-day wait and the payday rule of ADR 0099.

## Context

ADR 0099 kept the cycle open until the salary is logged, but only by moving its end date. Figures were still divided by days that nobody knew: with the salary late, safe to spend shared the money over two made-up days, and Details projected a month's saving to a date that meant nothing. With a payday before the stored end, safe to spend counted days after the salary.

The payday came from a scored rule that ignored the logs until there were three.

## Decision

### The server says how long the money has to last

The cycle in force carries, next to `nextSalary`:

- `spendUntil`: the day before the predicted payday. Safe to spend, the days left and Details count to it, also when it is before the stored end.
- `isWaiting`: that day is over and no salary is logged. `spendUntil` is then null.
- `plannedEndDate`: the stored end, when the shown one differs. `endDate` is only how far the plan shows.

While waiting, all apps follow the same rules:

- Safe to spend is all the free money, called "left to spend", with "salary due today" or "salary 3 days late". It is not divided.
- Details covers the days that happened. It shows no projection, and Plan, Details and Accounts show no "before salary" balance.
- A bill planned further ahead keeps its own date. A new entry belongs to the cycle that waits.
- A salary cycle made ahead (rollover) has not begun until its salary is logged.

Calendar months, uneven income and closed months work as before.

### The payday comes from a model that learns from each user's logs

- `forecastPayday` is a small Bayesian model with a hidden state: which day this employer pays (1 to 31, the last day), whether it moves off a weekend, and how much it varies. Each logged salary updates how likely every combination is, and a small chance of a new employer lets it forget.
- The day the user set is the starting belief, so it works from the first salary.
- Its starting beliefs are fixed by hand. What it learns is each user's own, worked out from the ledger each time. Nothing is stored and no data leaves the server.
- It gives a date and how sure it is. The date is what the apps use.
- Until three salaries are logged, a salary can also be logged around the day the user set, so an odd first payout cannot lock the next one out.

### How it compares with the rule

Measured on made-up employers, because one user has too few salaries to measure on. Share of exact days, rule then model:

| Case | Rule | Model |
| --- | --- | --- |
| 1 or 2 salaries, right day set, fixed payday | 100% | 100% |
| 1 or 2 salaries, right day set, a day or two off | 60% | 57% |
| 1 or 2 salaries, wrong day set, fixed payday | 2% | 94% |
| 3 or more salaries, fixed payday | 100% | 100% |
| 3 or more salaries, often late | 14–16% | 15–16% |
| New employer after 6 salaries | 56% | 86% |

So it is better early with a wrong set day and after a change of employer, and about equal otherwise. With an employer that varies a lot, neither is good, and the model can be slightly worse in days.

## Consequences

- No database change.
- The server must be live before an Android release with this. An older Android version shows all the money left as "safe to spend today, 1 day left" while the salary is awaited.
- A learned date is harder to explain than a rule, but it can be recomputed from the log.
