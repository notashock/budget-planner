# 0111: What is planned on cards is shown apart from what is owed

Status: proposed (asked for by Ashok, 2 Jan 2027). Adds to ADR 0083.

## Decision

**Two figures, everywhere.** "Owed" is what was already spent on a card and not paid back. "Planned" is what is planned on it in this period and has not happened. A planned payment never counts as owed, also when its day has passed without it being paid.

**Set aside from nothing.** A planned card payment takes no money from the accounts: it goes on the card's next bill. So it lowers neither "Free to spend" nor the upcoming bills, and Plan's bar lists it without giving it a part.

**Where.** Plan's split, a card's page on Plan and its Details, the Cards section on Accounts (with each payment), and the card's row on Wealth. An account on Plan shows what is planned on the cards it pays.

## Consequences

- The engine sends `planned` and `plannedPayments` per card, and `cardPlanned` for the whole and for each account. A closed period has none.
- Android needs a new version to show it.
