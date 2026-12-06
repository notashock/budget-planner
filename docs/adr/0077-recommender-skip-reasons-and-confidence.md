# 77. Recommender: skip reasons, confidence, currency grouping

## Status
Accepted

## Context
Phase 6 of `docs/DATE_RECOMMENDER_UPGRADE_PLAN.md`. The recommender returned a date or "no", plus one sentence. The UI could not say why an earlier day was not offered, or how much to trust a date. Amounts always used Indian digit grouping.

## Decision
1. **`skippedDays`**: `{ from, to, reason }` ranges of consecutive days with the same reason. On a safe result they cover the days before the chosen one; on a result with no date, every candidate day. Reasons, first cause first:
   - `floor`: scheduled money alone breaks the floor;
   - `pace`: expected day-to-day spending breaks it;
   - `goal_reserve`: other goals' monthly set-asides break it;
   - `day_balance`: that day's own balance is short;
   - `account_min`: the funding account would drop below its minimum;
   - `headroom`: safe, but waiting keeps far more buffer.
2. **`confidence`** on safe results: `low` if the date depends on an uncredited salary, or if there is no past-cycle history and fewer than 7 days of this one; `high` with 2 or more past cycles; otherwise `medium`. `null` when there is no date.
3. **Digit grouping** follows the currency: lakh/crore for `₹`, thousands otherwise.

## Not done
- **F16** (account with no daily data read as 0) was a false finding. The simulation builds a daily series for every account it is given. A missing series means the account is unknown to it (archived or deleted), so 0, which blocks funding, is the right answer. A code comment says so.
- No per-user locale setting exists. Grouping keys off the currency symbol.
