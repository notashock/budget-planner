# 0115. Savings name one reason at a time

Status: accepted (asked for by Ashok, 2 Jan 2027). Changes how ADR 0108 shows what the savings are for.

## Decision

Plan shows the savings in one row with no list under it: "Savings (Emergency fund remaining ₹47,000)".

- The reason is the emergency fund until it is full, then the open goal with the highest priority that still needs money. Between goals of the same priority, the soonest comes first.
- A reason that has reached its amount is dropped. With none left, or before the fund can be sized, the row is just "Savings".
- Every account shows the same reason as "All accounts".

Goals are now filled by priority first. They were filled by date only.

## Consequences

- `savingsFor` stays in the API for Wealth's list and for Android versions before this one.
