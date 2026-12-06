# 72. Prudent purchase-date recommender: pace as a hard rule, one input builder

## Status
Accepted

## Context
Review in `docs/DATE_RECOMMENDER_UPGRADE_PLAN.md` (Phase 1) found the recommender could call a purchase date safe when it was not:
- The simulated timeline has no future day-to-day spending. The pace check only broke ties and fell back silently to pace-unsafe days.
- Pending debits were left out of the spending pace.
- The four server call sites built engine settings by hand. None passed credit cards, so card bills due this month were missing and card swipes looked like cash spending. The single-goal route dropped the funding account it was given.
- Today was never offered, although ADR 0006 and 0041 specify `currentDay..daysInMonth`.

## Decision
1. Every balance point from the purchase day to month end is reduced by `burnRate × (point day − today)` before the floor test. A day is safe only if it passes that test.
2. When no day passes, but one would without future day-to-day spending, the result is `status: 'tight'` with `feasible: false` and no date. The other results are `'safe'`, `'infeasible'` and `'account'`. `status` is additive: `feasible` stays a boolean.
3. Pending debits count toward the spending pace.
4. Today is a candidate.
5. `buildSimulationSettings()` and `loadRecommenderInputs()` in `simulationService.js` are the only way to build engine settings. The Plan screen, the entry modal, the Goals screen, the single-goal route and goal auto-defer/revive all use them.

## Consequences
- Some goals that were "feasible" become "tight", and goal auto-defer parks them. This is intended (prudence), but users will see dates move.
- `savingsBuffer` and `projectedLowestBalance` are now net of expected spending, so they are lower than before.
- Known gap: the recommender scans calendar days (`{ year, month }`), while salary-cycle periods run e.g. 26 Nov–25 Dec. Fixing this is part of Phase 3 (multi-cycle horizon).
