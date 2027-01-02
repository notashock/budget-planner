# 0112. The money on a bill's due date comes from past cycles

Status: accepted. Changes ADR 0109.

## Decision

**Income and spending after this cycle.** A card bill often falls due in the next cycle. What comes in and goes out by then is now estimated from the last three cycles: for each, what had come in and gone out of the bank accounts by the same day of the cycle, then the middle of the three. It was the salary set in Settings, the plans already known and everyday spending at the current pace.

- Spending is everything paid from an account: bills, everyday spending and investing. Card swipes, transfers and money held for or lent to others are left out. A refund lowers it.
- It is never less than the bills already planned for those days, so a new large plan still counts.
- Income starts on the predicted payday, so nothing is expected before it.
- A cycle with nothing logged, or logged only from its second fifth on, is no guide and is left out. With none left, the old way stays.

**This cycle** is unchanged: its own plans, and everyday spending at a pace that leans on past cycles early on.

**The card shows less.** The apps no longer show the working ("Free money by"). They show what pays each bill, and "Safe to spend on card": without savings, with savings, and the pace.

## Consequences

- The API keeps `payability.money` for Android versions before this one. There `everyday` stops at the end of this cycle and `expenses` carries the estimate after it. The figures still add up.
- The middle of three ignores one unusual cycle, and follows a raise once two cycles have it.
- No new query: the last three cycles' entries were already read.
