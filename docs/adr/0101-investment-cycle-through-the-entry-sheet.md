# 0101: Investments and assets from buying to selling, through the entry sheet

Status: proposed (asked for by Ashok, 30 Dec 2026).

## Context

A holding (ADR 0098) was a value typed by hand, apart from the entry that paid for it. Nothing recorded money coming back, so a sale had to be logged as a refund or as income, and no screen could say what an investment had gained. The income form listed fixed sources, most of them never used, and could not take a new one.

## Decision

### Moves are ordinary entries, linked to the holding

- The entry sheet has a fifth kind, **Invest**: *Bought*, *Sold*, *Paid me*, and *Already own* for something bought before the app (no entry, no money moved).
- **Bought** is a spend in the category Investment or Asset. It counts as invested, not as spending.
- **Sold** is up to two entries sharing `holding_move_id`: a negative spend for the cost that came back (invested goes down) and an income "`<name>` gain" for the rest. Selling a part returns the same part of the cost.
- **Paid me** (interest, dividend, rent) is income. The holding keeps its value.
- A loss is shown on the holding only. It is neither spending nor income, because no money moved that day.
- "Sold all of it" closes the holding. It moves to **Sold**, with what it gained or lost.
- What was put in, taken out, paid and gained, and today's value are worked out from the linked entries on every read (`packages/engine/src/holdings.js`). Nothing is stored twice, so editing or deleting an entry corrects them. Typing a new value covers every entry before it.
- Deleting one entry of a sale deletes the whole sale and opens the holding again. A sale is edited whole, from either entry.
- A plain spend becomes money put into a holding through **Change type**. "Includes logged" links the logged investments to the holding.
- After a holding is deleted its entries keep their link, so they are not counted as logged investments again.

### Data

Nullable columns only, added when the server starts: `transactions.holding_id`, `holding_role`, `holding_move_id`, `holding_at`; `holdings.cost`, `value_set_at`, `closed_move_id`. `holding_id` has no foreign key, for the reason above. No existing row changes. An unknown cost stays unknown, and then no gain is shown.

### Income sources are learned

- Sources look and work like spending categories: the most used are chips, the rest and a new name are under *Other*. A source never used is not offered; three starting ones are, until the first is used.
- The suggested source comes from a second model of the kind in ADR 0095, trained on the user's own incomes. It is a naive Bayes classifier that learns from each save and stays quiet until its past guesses for this user were right often enough. A small word list only starts it.
- Salary is not a source of its own. On Android, where it is logged from this form, it is offered while it can be logged.

## Consequences

- The server must be live before an Android release with this: older servers answer 404 to `/wealth/moves`.
- A monthly investment plan is not linked to a holding by itself. Its paid entry can be, through Change type.
- Which chips come first is still a count of recent uses, not a model.
