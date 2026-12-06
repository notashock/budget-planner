# Purchase-Date Recommender: Review and Upgrade Plan

Reviewed 2026-12-06, from an accounts-manager / CA point of view (prudence, matching, liquidity, consistency).

## 1. What exists today

Engine: `packages/engine/src/recommender.js`
- `recommendPurchaseDate()`: one goal, one month.
- `evaluateGoalsWithReservation()`: many goals in priority order. Each feasible goal is booked as a synthetic one-time item, so the next goal sees less cash.

Callers (all on the server; the mobile Dart engine has no recommender):

| Caller | Used for | Inputs passed |
|---|---|---|
| `monthLifecycle.js:709` (`POST /periods/:y/:m/recommend-purchase-date`) | Entry modal, web + mobile | accounts, transfers, salary account |
| `goalExecution.js:58` | Goals screen (reservation) | via `evaluateGoalsWithReservation` |
| `goalExecution.js:375` | single goal check | no accounts, no transfers, no salary account |
| `budgetExecution.js:954 / 1013` | auto-defer / auto-reactivate goals | own set |

Pipeline:
1. Candidate days = tomorrow .. month end (future month: day 1 .. end).
2. Burn rate = max(actual unplanned spend / days passed, unplanned allowance / days in month).
3. "Heavy bill" = planned item ≥ 15% of income. Prefer days after the last heavy bill.
4. Run `simulate()` once. For each day d: buffer = lowest balance from d to month end − price − safety floor.
5. Safe day = buffer ≥ 0, balance on d covers price + floor, funding account stays above its minimum.
6. Pick: days after heavy bills → pace-safe days (buffer − burn × days left ≥ 0) → fewest planned outflows that day → earliest.
7. No safe day → `feasible: false`, "wait for next month".

Strengths worth keeping: never returns a fake date; floor-based; account-level check; priority reservation across goals; plain-language explanation.

## 2. Findings

Ranked by money risk to the user.

### High: can recommend a date the user cannot afford

**F1. Future unplanned spending is not in the safety test.**
`simulate()` daily balances do not draw down the unplanned allowance (allowance only appears in the summary, `simulator.js:1440`). So `buffer` assumes zero discretionary spend after today. The pace check (`paceBuffer`) is only a preference: if no day passes it, the code silently falls back to the non-pace-safe pool (`recommender.js:252-253`) and still says `feasible: true`.
CA view: breach of prudence. Expected outflows must be provided for, not used as a tie-breaker.

**F2. Credit cards are invisible to the recommender.**
The Plan screen simulation gets `creditCards` (`monthLifecycle.js:258`); no recommender caller passes them. Card bills due this month are missing from the cash timeline, so the "lowest balance" is overstated.
It also misses the biggest legitimate timing lever: buying on a card just after the statement date pushes cash out by up to ~50 days. `cardPayability.js` already scores this.

**F3. Expected salary is treated as cash in hand.**
If salary is not yet credited, the simulation still counts it on the expected day. A late salary (common around month-end and holidays) turns a "safe" date unsafe. The output does not say the date depends on an uncredited salary.

**F4. Pending debits are ignored in the burn rate.**
`tx.status !== 'successful'` is dropped (`recommender.js:120`). Pending card or UPI debits are real liabilities. Conservative practice counts them.

### Medium: inconsistent or noisy answers

**F5. The same goal gets different dates on different screens.**
Four callers build `settings` by hand with different fields (see table). The entry modal sees account limits; the single-goal check and auto-defer do not. Auto-defer can park a goal that the modal calls safe, or the other way round.

**F6. Burn rate is unstable early in the month.**
`spend / max(1, currentDay)`: one ₹8,000 spend on day 2 reads as ₹4,000/day for the rest of the month. No outlier cap, no history from earlier cycles, no weekday/weekend pattern.

**F7. Today is never a candidate.**
`candidateStartDay = currentDay + 1` (`recommender.js:84`). ADR 0006 says `d >= currentDay`. A user who can safely buy today is told to wait.

**F8. The 15% "heavy bill" threshold is arbitrary.**
With no income set it falls back to `max(cost, ₹100)`. Since buffer already uses the lowest balance to month end, "after heavy bills" adds little safety and can push the date late for no benefit.

**F9. Selection order is odd.**
Primary sort is "fewest planned outflows on that day". Among many zero-outflow days it then takes the earliest. Buffer size only matters in the fallback. A day with a ₹50 bill loses to a day with a smaller buffer.

### Medium: missing accounting concepts

**F10. Horizon stops at month end.**
Infeasible = "wait for next month", with no date. `simulate()` already supports `nextIncome` (`simulator.js:121`) and salary cycles cross calendar months. A real answer is "earliest safe date is 3 Jan, after salary".

**F11. Goals ignore money already saved.**
Reservation books the full `targetAmount` on the purchase day. No `savedAmount`, no sinking fund (set aside ₹X per cycle until the target date). `planInsights.js:389` already reads `g.targetDate`; the recommender does not.

**F12. Annual and quarterly liabilities are not accrued.**
Insurance premiums, school fees, advance tax (15 Jun / 15 Sep / 15 Dec / 15 Mar), property tax: if they fall next month, this month's recommendation spends money that should be provisioned. Matching principle: set aside a monthly share of known periodic liabilities.

**F13. Static safety floor.**
One fixed amount. A CA would size the emergency reserve as N months of essential expenses (typically 3-6), and grow it as fixed costs grow.

**F14. No payment-mode comparison.**
Cash vs card vs EMI (no-cost or interest-bearing) changes both the date and the true cost. Not modelled.

**F18. The recommender scans calendar days, not the salary cycle.**
It passes `{ year, month }` to `simulate()` and loops `1..getDaysInMonth()`. The Plan screen passes the period's `startDate` / `endDate`. For a 26 Nov–25 Dec cycle the two disagree. Found during Phase 1; fix with Phase 3.

### Low

- **F15.** Explanation hard-codes `en-IN` grouping and gives no confidence level or reason codes. The UI cannot say *why* a day was skipped.
- **F16.** Account check uses `minAccBal = 0` when an account has no daily data, which reads as "empty" and can block valid funding.
- **F17.** Multi-goal order is priority then creation. No option to fit a cheaper low-priority goal earlier when a big high-priority goal is infeasible this month. The current behaviour is fine; this is a product choice.

## 3. Upgrade plan

Each phase is one PR with tests in `packages/engine/test/`. Phases 1-2 change answers users already see, so they ship first.

### Phase 1: Correctness (prudence) (done, ADR 0072)

Fixes F1, F2, F4, F5, F7. As built: `feasible` stays a boolean, and a new additive `status` field (`safe | tight | infeasible | account`) replaces the `feasible: 'tight'` idea below. A string `'tight'` would be truthy in every client `if (rec.feasible)`.

1. **One settings builder.** Add `buildRecommenderContext(userId, year, month)` in `monthLifecycle.js`, reusing the Plan screen's sim inputs (accounts, transfers, salary account, `creditCards`, `nextIncome`). Point all four callers at it. Test: the same goal gets the same date from every path.
2. **Pace becomes a hard rule.** Safe = `paceBuffer >= 0`. Drop the silent fallback. Keep `buffer >= 0 && !pace-safe` as a new soft state, `feasible: 'tight'`, with its own explanation.
3. **Count pending debits** in burn (status `pending`), not just `successful`.
4. **Allow today** (`candidateStartDay = currentDay`) when today's balance after already-logged spend covers price + floor.
5. Pass `creditCards` so card bills due this month are in the timeline.

Acceptance: existing `engine.test.js` and `goal_evaluation.test.js` updated, plus new cases for card bill in month, pending debit, today-is-safe and pace-unsafe.

### Phase 2: Robust burn rate (done, ADR 0073)

Fixes F6, F8, F9. As built: the spike cap applies only to periods with 5+ spends. History skips periods with nothing logged. `heavyBillDays` stays in the response (pinned by the mobile fixture) but no longer affects the date.

1. Burn = blend of this cycle's pace and the median of the last 3 cycles, weighted by days passed (early month leans on history). Cap single transactions above the 90th percentile.
2. Drop the 15% heavy-bill rule. The lowest-balance-to-month-end check already covers it.
3. Selection: among safe days, take the earliest day whose buffer is ≥ 90% of the best buffer. This is simple, explainable, and stops the bill-count quirk.

### Phase 3: Multi-cycle horizon (done, ADR 0074)

Fixes F10, F3, F18. As built: the next-cycle date goes in an additive `nextCycle` field and the explanation, while `feasible` stays false. The entry-modal route now decides past, current or future from the period's own dates.

1. When infeasible this month, run the same scan over the next cycle using `nextIncome`. Return `recommendedDate` in the next cycle plus `crossesCycle: true`.
2. Flag `dependsOnSalary: true` when the chosen date is on or after an uncredited salary. Explanation: "Safe only once salary is credited (expected 1 Jan)."
3. Auto-defer uses the new date instead of a bare "deferred".

### Phase 4: Card timing (done, ADR 0075)

As built: the card option scores swiping now on the current bill, with expected spending provided for until the due date. The "after statement date" swipe is returned as an unscored tip.

Fixes F2 (lever) and part of F14.

1. If the goal can go on a card, compute the cash date = that card's bill due date. Recommend the swipe day just after the statement date, provided `scoreCardPayability` stays in a good band after adding the purchase.
2. Output both options: "Pay cash on 18 Dec, or swipe card on 21 Dec (bill due 10 Feb)."

### Phase 5: Provisioning (accrual) (partly done, ADR 0076)

As built, engine and server only: other goals' monthly share is provisioned (by priority), dated goals get a per-period saving amount, and floor advice is reported, not enforced. Still open, because they need schema and UI: `savedAmount`, quarterly/yearly plans, and a floor-months setting.

Fixes F11, F12, F13.

1. Goals: use `savedAmount` and `targetDate`. Reserve only the unsaved part. Suggest a per-cycle sinking-fund amount = remaining ÷ cycles left.
2. Periodic liabilities: items with `frequency: annual | quarterly` get a monthly provision (amount ÷ months to due date), subtracted before the floor test.
3. Optional dynamic floor = N × average essential monthly outflow, with the user choosing N (default 3).

### Phase 6: Explainability (done, ADR 0077)

As built: `skippedDays` ranges, `confidence`, and digit grouping by currency. F16 turned out to be a false finding: a missing daily series means an unknown account, and 0 is the right answer.

Fixes F15, F16.

1. Return `reasons: [{day, code}]` for skipped days (`floor`, `pace`, `account_min`, `card_bill`, `salary_pending`), so the UI can show "why not earlier".
2. Add `confidence: high | medium | low` from history depth and salary status.
3. Locale and currency come from user settings, not hard-coded `en-IN`.
4. Treat an account with no daily data as its opening balance, not 0.

## 4. Not in scope

- EMI and loan-interest comparison (F14 beyond cards): needs interest data the app does not store.
- Sale and festival timing: no price data.
- Tax advice on purchases (GST input credit, 80C and similar): personal-finance app, not a business ledger.

## 5. Risks

- Phase 1 step 2 makes some goals that show "feasible" today show "tight" or "infeasible". Users will see dates move. Release note needed.
- Auto-defer (`budgetExecution.js`) runs on every transaction. Phase 2 history lookups must stay cheap: cache per cycle.
- `api_v1_parity.test.js` pins response shape. New fields must be additive.
