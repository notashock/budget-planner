# 0096: A spend shows its net amount, and its refunds are inside it

Status: proposed (asked for by Ashok, 26 Dec 2026).

## Context

A refund can name the spend it gives money back for (ADR 0062). It was still listed on its own day at its own amount, the spend kept its full amount, and category totals either ignored the refund (Transactions) or put it in the refund's own category and month (Details).

## Decision

- **Display only.** Saved amounts, account balances and the Plan simulation do not change. Each refund still moves its account on its own day.
- On Transactions and Plan a closed spend shows its amount less its refunds and a tag, "1 refund". Opened, it shows the amount paid and each refund, which opens to its own details and actions.
- Where refunds are always listed (the entries in Details, an account's recent activity) the spend shows the amount paid, with its refunds right under it, on the spend's day. So a net amount is never beside the refunds it already counts.
- A refund whose spend is not in the same list (another month, an account filter, today's list on Plan) keeps its own row, naming its spend.
- Spending figures follow the spend: the refund comes off the spend's day, month, category and account. So a December refund lowers November's spending in Details, while December's balance goes up.
- Entry counts count a spend with its refunds as one.
- An unlinked refund is unchanged.
- The server sends a spend's refunds with it as `refunds`, because one can be in another month. The apps combine them with the refunds in their own list, which wins, so a change not sent yet counts at once.

## Consequences

- The rule lives in `linkRefunds` (`packages/engine/src/refunds.js`) and its Android copy `lib/models/refund_links.dart`. They must change together.
- Plan's month totals stay cash figures: a refund counts in the month the money came back. They can differ from Details when a refund comes in a later month than its spend.
