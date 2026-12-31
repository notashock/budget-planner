# 0104: The savings are split by account, and a gap of the leftover stays free

Status: proposed (asked for by Ashok, 31 Dec 2026). Changes how much ADR 0084 raises the minimum balance by.

## Decision

**By account.** The overall minimum balance is still one figure per month. It is now shown by account.

- An account's own minimum balance is its cap: the most it keeps of the overall savings. It also can't keep more than it has.
- Savings that don't fill every cap are shared in proportion to the caps. Savings above all the caps are "Any account".
- The parts always add up to the "Minimum balance" on Plan. Changing an account's minimum moves savings between accounts and does not change the overall figure, except in a month without one of its own, where the overall figure is the sum of the accounts' (as before).
- `simulation.savingsSplit` has the split and each account's simulation has its part as `savings`. Wealth lists it inside Savings. Accounts shows it on the account's page as "Saved here".

**A gap.** Logging a salary raises the minimum balance by the leftover less a gap, no longer by whole ₹1,000s. The gap is a tenth of the leftover, and at least ₹500. It stays free to spend. The raise is in whole rupees.

## Example

Minimum ₹10,000, closing with ₹14,700: ₹4,700 is left over, the gap is ₹500, and the new minimum is ₹14,200. With HDFC at ₹5,000 and ICICI at ₹2,500 as their minimums, HDFC keeps ₹5,000, ICICI ₹2,500 and any account ₹6,700.

## Consequences

- Nothing is moved between accounts and no column is added.
- An account that has less than its minimum shows the smaller amount, and the rest shows under "Any account".
- Older Android apps get the new raise and the Wealth split, since the server works out both.
