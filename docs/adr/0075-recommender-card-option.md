# 75. Recommender: pay-by-card option

## Status
Accepted

## Context
Phase 4 of `docs/DATE_RECOMMENDER_UPGRADE_PLAN.md`. Paying by credit card moves the cash out to the bill's due date. When the card's next bill stays payable, that is the most useful timing lever a user has, and the recommender ignored it. The simulator already scores each card's next bill (`cards[].payability`: capacity at the due date after the safety floor and goal reserves, projected bill, band).

## Decision
1. Each result gets an additive `cardOption`: the best card to put the purchase on now, or `null`. A card qualifies when:
   - its available credit covers the price;
   - its next bill, re-scored with `scoreCardPayability` after adding the price to the projected bill and to what is owed, stays **comfortable** or **on-track**;
   - day-to-day spending until the due date (the recommender's pace × days) is taken out of capacity first (prudence).
2. Fields: `cardName`, `swipeDate` (the first candidate day), `billDueDate`, `interestFreeDays`, `payabilityBand`/`Score`. There is also a tip: `laterSwipeDate` (the day after the statement date) and `laterBillDueDate` (a month after the current due date).
3. The explanation mentions the card as an alternative to a safe cash date. When cash breaks the floor, it says the card works. `feasible` and `status` still describe cash only.
4. The best card is the highest re-scored payability, then the most interest-free days.

## Consequences
- The later-swipe tip is not scored: that purchase lands on a bill in a cycle the simulator has not modelled yet.
- When cash is not feasible, recommending a card is a liability decision. It is offered only when the bill is still covered on its due date.
- Server unchanged: cards already reach the recommender through `buildSimulationSettings` (ADR 0072).
