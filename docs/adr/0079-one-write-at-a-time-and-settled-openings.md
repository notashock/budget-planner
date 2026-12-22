# One Write at a Time per User, and Openings from Settled Money

The milestone 1 audit found saves that arrived together leaving wrong balances, double salaries and refunds above the spend, and new months opening lower than the accounts.

- **Writes take turns per user.** Every service method wrapped by `transactional()` takes a transaction-level Postgres advisory lock on the user before it reads anything (`lockUserWrites`, `db/index.js`). It needs no schema change and works through a transaction pooler. Code that writes `transactions` outside those methods uses `withUserTransaction(userId, fn)`. Different users never wait for each other.
- **A month opens with settled money only** (`openingsAfter`, `monthHelpers.js`), replacing the add-back of ADR 0056. Unpaid bills move into the next month or stay behind; when one is settled later, the opening carry-forward trigger shifts later openings by it. Also taking them off the opening counted them twice.
- **A planned payment with a destination account is settled as a transfer**, so a card bill paid from Plan lowers what the card owes.
- **An account is archived only at a zero balance.** One emptied part-way through a month still takes part in that month's totals, but isn't shown.
- **An expected salary is not money in hand until it is logged** (`salaryNeedsLogging`). The server sets it for every plan, so Plan agrees with the accounts.
