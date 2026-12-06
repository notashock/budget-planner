# 76. Recommender: sinking funds for other goals, floor advice

## Status
Accepted

## Context
Phase 5 of `docs/DATE_RECOMMENDER_UPGRADE_PLAN.md`, scoped to the engine and server (no schema or UI change). The app already sets aside each open dated goal's monthly share (`getGoalMonthlyReserve`: target ÷ months left) for Safe-to-Spend. The recommender ignored it, so a new purchase could use money already earmarked for another goal. The safety floor is one fixed amount, with no guidance.

## Decision
1. **Sinking funds.** `settings.provisionGoals` lists goals whose monthly share must stay untouched. The share is taken off every day's buffer before the floor test (`pipelineDetails.goalProvision`). The server loads the user's goals into it.
   - **New purchase** (entry modal, single-goal check): all open dated goals.
   - **Goals screen** (`evaluateGoalsWithReservation`): goals ahead in priority order that are still saving up, plus goals from other periods. Goals already booked in full are in the reservations, so they are not counted twice. Lower-priority goals yield.
   - **Auto-defer and revive**: the same rule, by priority then age.
2. **Saving plan.** On the Goals screen a dated goal gets `recommendation.sinkingFund = { perPeriod, periodsLeft, targetDate }`. When it does not fit yet, the explanation adds "Set aside ₹X a month to buy it by <date>".
3. **Floor advice.** `floorAdvice = { suggestedFloor, months, monthlyFixedOutflow, currentFloor }` appears when the floor is below `floorMonths` (default 3) × this period's recurring bills. A one-line note is added to the explanation. It is not enforced.

## Not done (needs schema and UI)
- Money already saved toward a goal (`savedAmount`).
- Quarterly and yearly plans with monthly provisions.
- A user setting for floor = N months.

## Consequences
- A purchase now competes with the user's dated goals, so fewer purchases fit early in a goal's saving window.
- The recurring-bill list moved up in the function. It is shared by the next-cycle projection and the floor advice.
