# 0108: The savings are divided between the accounts, and say what they are for

Status: proposed (asked for by Ashok, 2 Jan 2027). Changes what an account's Safe-to-Spend keeps back. The month's figure and how it grows stay as in ADR 0084.

## Decision

**One name.** The month's minimum balance is called "Savings" on Plan, on Wealth and in the salary forms. Plan's bar shows it together with this month's goal shares, as Wealth already did.

**Divided.** An account can hold what its bills, held money, card bills and own goals leave over, less ₹1,000 that stays free. The savings fill the accounts up to that. Savings that fit more than once are shared in proportion. Goals paid from an account keep their share there.

**What for.** The savings go to the emergency fund until it is full, then to goals, soonest first. Each row says what it still needs. The fund has the size and the missing amount that Wealth shows: both come from the same rules. What is left after that is "Other savings".

**Worked out, not stored.** All of it follows today's balances, bills and goals. No money is moved and no column is added.

## Example

Savings ₹13,000. Salary account: ₹20,000, ₹3,000 after bills, so it keeps ₹2,000. Second account: ₹25,000, ₹10,000 after bills, so it keeps ₹9,000. Each has ₹1,000 to spend.

## Consequences

- The accounts can hold less than the savings together, as in the example (₹11,000 of ₹13,000), because the ₹1,000 gaps come first. "All accounts" still keeps back the whole figure.
- An account's own minimum balance no longer lowers its Safe-to-Spend. It is the bank's limit: the app still warns before the account drops below it.
- The server sends `savings` and `savingsFor`, for the whole and for each account. Android versions before this one keep showing the account's minimum balance.
