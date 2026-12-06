# 74. Recommender: salary-cycle days, salary dependency, next-cycle date

## Status
Accepted

## Context
Phase 3 of `docs/DATE_RECOMMENDER_UPGRADE_PLAN.md`. Three gaps were left after ADR 0072 and 0073:
- **F18.** The recommender scanned calendar days and passed only `{ year, month }` to the simulator. A salary cycle (26 Nov–25 Dec) was therefore treated as December 1–31, and dates could fall outside the period. The entry-modal route also decided "current month" by calendar month, so a cycle that started in the previous calendar month counted as future. A future period counted as current whenever the client sent its day.
- **F3.** Expected salary counted as cash in hand. A late salary turns a "safe" date unsafe, and the user was not told the date depended on it.
- **F10.** "Not this month" came with no date.

## Decision
1. **Cycle days.** The recommender uses the simulator's `cycleFrame` when the period has `startDate` and `endDate` that cross a month. The server passes both. `currentDay` stays a day of the month and is mapped into the cycle, as the simulator already does.
2. **Current period.** The entry-modal route uses `resolveCurrentDay(month)`, which compares the period's own dates with today. The client's day refines only a period that is current. Past periods return "Month has concluded".
3. **Salary dependency.** If the salary is not credited (`isSalaryCredited` false and the salary event is not actual), the chosen day is re-tested with income removed. If that test fails, the result has `dependsOnSalary: true` and `salaryExpectedDate`, and the explanation says so. The date itself is not withheld.
4. **Next cycle.** When no day this period passes, the engine projects the next period and runs the same test on it. The projection has:
   - opening cash: this period's paced closing balance;
   - income: `settings.nextIncome`;
   - this period's recurring bills (legacy recurring items, and planned transactions with a recurrence, counted once);
   - card balances still owed, on their due date.

   The result goes in an additive `nextCycle` field (`recommendedDate`, `status`, `savingsBuffer`, `dependsOnSalary`). The date is also appended to the explanation and to auto-defer's `deferredReason`. `feasible` stays false, so no client schedules into a period it is not showing.

## Consequences
- The next-cycle projection is aggregate cash only. It has no per-account or funding-source check, and it does not see one-off plans already made for that period. Its date is an estimate, labelled as next cycle.
- Each infeasible recommendation runs one more simulation, and each safe one with an uncredited salary runs one more.
- This differs from the plan's wording ("return `recommendedDate` in the next cycle"): a next-period date in `recommendedDate` would be read as this period's date by every client.
