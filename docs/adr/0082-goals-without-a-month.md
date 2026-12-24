# 0082: Goals without a month

Status: accepted (Ashok, 22 Dec 2026)

## Decision

- `goals.month_id` may be empty. Only a user who has no months gets such goals.
- `GET` and `POST /api/v1/goals` list and create them. Once a user has a month, `POST` refuses and the month's own route is used.
- Such a goal is checked against the money there is today: bank and wallet balances, less money held for others, unpaid plans and the minimum balance. Goals are checked in priority order, and one that fits keeps its price from the ones after it.
- Scheduling plans the payment for today, or the wanted date, without a month. There is no next month to defer to.
- When the user gets a first month, these goals join it, with their planned payments dated in it. So do the entries and plans dated in it, and unpaid plans from before; its opening balances are what older entries left.
- The first month comes from setting up a salary (Salary schedule, or the month menu). A salary already logged by hand (same day, amount and account) is used, not added again. An income within a week and a fifth of the amount is asked about first.

## Why

A user with variable income has no months, so they could not save a goal at all. There is no expected salary to find a safe date from, so the check says only what fits now.

Making the column optional changes no existing row.
