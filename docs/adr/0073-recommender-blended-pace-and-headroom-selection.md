# 73. Recommender: blended spending pace and headroom-based date choice

## Status
Accepted. Supersedes the "schedule after heavy bills" rule of ADR 0006 and the load-smoothing rule of ADR 0041 for purchase dates.

## Context
Phase 2 of `docs/DATE_RECOMMENDER_UPGRADE_PLAN.md`. After ADR 0072, a recommended date must keep the safety floor through month end after expected day-to-day spending. Two problems remained:
- Pace was `spend so far ÷ days passed`. One ₹8,000 spend on day 2 read as ₹4,000/day for the whole month.
- The date was picked by "after the last bill of 15%+ of income", then "fewest planned outflows that day". Both rules were arbitrary. Neither added safety, because the floor test already covers every day through month end. They could delay a purchase for nothing, or pick a day with a smaller buffer.

## Decision
1. **Spike cap.** `unplannedDailyRate()` caps each spend at the 90th percentile of that period's spends, when there are 5 or more. The money is still spent (it is in the balance). Only the rate projected forward ignores the spike.
2. **Blend with history.** The server sends `burnHistory`: the daily rates of the last 3 periods that have anything logged. Pace = `w × this period + (1 − w) × median(history)`, where `w = days passed ÷ days in period`. Early in a period, history dominates. With no history, this period alone is used. The planned allowance rate remains a floor on the pace.
3. **Date choice.** Among safe days, take the earliest whose buffer is at least 90% of the best buffer this period. This means: as soon as it is safe, unless waiting (for example, for salary) gives far more headroom.
4. `heavyBillDays` is still reported for the UI. It no longer affects the date.

## Consequences
- Dates move earlier when the floor already holds (often today). They move later when buying now would use up most of the headroom before income arrives.
- Each recommendation runs two extra queries (prior months, then their transactions). Auto-defer runs this on every transaction write.
