# 0109: Card payability shows what pays each bill

Status: proposed (asked for by Ashok, 2 Jan 2027). Changes point 7 of ADR 0070 and the wording of the notice in ADR 0083.

## Context

The score compared a bill with one cash figure. That figure left out everyday spending and next month's bills, kept savings out without saying so, and was only worked out for the next bill's date. The answer was a number out of 100 and a paragraph.

## Decision

**Boundaries.** A bill is paid from free money first, then savings. What neither covers is short. The worst of a card's bills gives its status: Covered, Uses savings or Short.

**The money on the due date.** Balance now (own money) + income − expenses − everyday spending − other cards' bills due earlier − savings = free money.

- Income: planned income and every salary expected by then.
- Expenses: this period's plans, plans already saved for later, and the next occurrences of monthly plans.
- Everyday spending: the user's pace until then, this period's blended with the last three as the recommender does. Spending on cards is left out, because the bill holds it. With no past periods, the first week's spending is spread over seven days.
- Savings: the month's savings, and the goal share of every period begun by then.

**Each bill on its own date.** The bill owed now is judged on its due date, which can be before the next salary. The next one is this cycle's spend so far plus the card's pace for the days left. The pace leans on the last three bills early in the cycle and on this cycle's own later (it was a fixed 60/40). With no past bills, the first days are spread over a week.

**Room left.** How much more can go on the card before savings are touched, and with them, never more than the limit left.

**Figures only.** The apps show these figures with their names and no advice. The unbilled notice on Plan shows only the amount and the due date: its three parts were removed at the user's request.

## Consequences

- The 0-100 score stays in the API, where the purchase-date advice ranks cards by it. The status sets its range (65+, 40-64, under 40). Late payments and a full card only move it inside that range.
- The purchase-date advice still wants a tenth to spare in free money before it suggests a card.
- `statement` and `message` stay for Android versions before this one, as one line of the same figures.
- The simulation reads planned rows after the period and the last three periods' entries, in one more query, and only for the running period of a user with cards.
- Savings are not expected to grow with the next salary (ADR 0084): that is known only when it is logged.
