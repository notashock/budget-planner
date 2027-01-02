# 0108: The savings are divided between the accounts, and say what they are for

Status: proposed (asked for by Ashok, 2 Jan 2027). Changes what an account's Safe-to-Spend keeps back. The month's figure and how it grows stay as in ADR 0084.

## Decision

**One name.** The month's minimum balance is called "Savings" on Plan, on Wealth and in the salary forms. Plan's bar shows it together with this month's goal shares, as Wealth already did.

**Divided.** Every account saves the same percentage of what it has left after its bills, held money, card bills and own goals. The percentage is the savings over all that is left in the accounts. The rest of each account stays free to spend. Goals paid from an account keep their share there.

**What for.** The savings go to the emergency fund until it is full, then to goals, soonest first. Each row says what it still needs. The fund has the size and the missing amount that Wealth shows: both come from the same rules. What is left after that is "Other savings".

**Worked out, not stored.** All of it follows today's balances, bills and goals. No money is moved and no column is added.

## Example

Salary account: ₹20,000, ₹3,000 after bills. Second account: ₹25,000, ₹10,000 after bills. With savings of ₹10,400, that is 80% of the ₹13,000 left: they keep ₹2,400 and ₹8,000, and have ₹600 and ₹2,000 to spend.

## Consequences

- The accounts' savings add up to "All accounts", and so does what is free, unless an account is overdrawn or has more bills than money.
- When the savings are as much as all that is left, every account saves 100% and has nothing free, as "All accounts" says too. A fixed ₹1,000 kept free in each account was tried first; Ashok asked for percentages instead (2 Jan 2027).
- An account's own minimum balance no longer lowers its Safe-to-Spend. It is the bank's limit: the app still warns before the account drops below it.
- The server sends `savings` and `savingsFor`, for the whole and for each account. Android versions before this one keep showing the account's minimum balance.
