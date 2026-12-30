# 0098: A balance sheet on the Wealth tab, with next steps worked out by rules

Status: proposed (asked for by Ashok, 28 Dec 2026; one set of figures with Plan, Goals and Accounts asked for the same day).

## Context

Ashok asked for the Goals screen to show their balance sheet (savings, assets, investments) and for suggestions, from their income and spending pattern and well-known personal finance ideas, on where money should go. The app knew accounts, cards and money held or lent, but not property, loans or what an investment is worth today.

## Decision

### Balance sheet

- The Goals tab becomes **Wealth**. Goals stay on it. A closed month's review still shows only its goals.
- A new table, `holdings`, keeps investments, assets and loans at the value the user last typed. Saving one moves no money.
- Money logged as invested in Transactions counts as an investment at the amount logged. A holding can say it includes that money, so it is not counted twice.
- Net worth = accounts + investments + assets + money lent, less loans, billed card dues, overdrawn accounts and money held for people. Unbilled card spending stays a notice only (ADR 0083).
- The total on Accounts and in Details counts only accounts and billed cards, so it is now labelled **Net cash**. Its sum has not changed.

### The same figures as Plan, Goals and Accounts

- **Savings** are not all the money in accounts. They are what Plan keeps back: the month's **minimum balance** (ADR 0084) plus **goal savings**. The server runs Plan's own simulation for them, so the two screens cannot disagree. The rest of the money in accounts is for bills and spending. Net worth is not affected by this split.
- Without months there is no plan, so savings are the default safety floor or the accounts' own minimums, and goals set nothing aside.
- A goal may have a date ("Wanted by"), on both apps, and none by default. Only a goal with a date sets money aside on Plan. Android's form used to put today's date on every new goal, which held back its full price in that month; web could not set a date at all.
- In the next steps, goals with a date get the share Plan sets aside for them first, right after what is overdue. When the month cannot cover it, the step says what they need.
- "Now" amounts leave out unpaid bills and goal savings, so they never spend money Plan has promised elsewhere.
- Goals are judged by the server alone. Web used to judge them again with other inputs and showed another shortfall than Android.
- A goal whose date is in a later month is scheduled on the recommended date of the month it is bought in, not on a date outside it.
- Plan's split opens Wealth.

### Next steps

Fixed rules, not a trained model. One person's few months are too little to train on, and each figure must be traceable to entries. The rules are common ground among personal finance writers, in our own words:

| Idea | Rule |
| --- | --- |
| Pay yourself first; own things that pay you | Investing is set aside from income before goals; a holding records what it pays a month |
| Half on needs, up to 30% on wants, at least 20% kept | The usual month is measured against 50/30/20 |
| A cushion before risk | An emergency fund of 3 months (6 if income is uneven), its first month before costly debt; see below |
| Cards make overspending easy | When too little is saved, wants paid by card come down first |
| Costly debt before investing | Loans at 10% a year or more are paid first, dearest first |

- The usual month is the median of the last six whole months, so one odd month does not move it. When income is uneven, the plan uses the leaner half of the months.
- Order: spend less on cards, then on the largest want paid another way, when less than 20% of income is kept; cover what is overdue; the emergency fund's 10% of income; goals with a date; the fund's first month; costly loans; the rest of the fund; invest; goals.
- Nothing is suggested before one whole month is recorded.
- No product, fund or return is named or promised. Rich Dad Poor Dad's bolder advice (borrowing to invest, dismissing savings and retirement plans) is left out: [advisers dispute it](https://www.investmentnews.com/guides/rich-dad-poor-dad-in-the-context-of-modern-financial-advice/263252).

### Every figure opens to what it is made of (asked for by Ashok, 29 Dec 2026 IST)

- The server puts each settled entry in one part of its month: income, need, want or invested, or none for money that only moved. The parts add up to that month's needs, wants and saved, and both apps list the entries by category under each.
- `months` gives the last six whole months and the running one, each with the month before it. A running month is set against the same days of the month before.
- Savings, bills and spending, held and lent open in place to lines that add up to the row. They used to jump to another tab, which said nothing about the figure. A link inside still goes there.
- The server words each next step: what to do, why, and the figures it comes from. The apps only draw them, so both say the same.

### One month, a mandatory emergency fund and card advice (asked for by Ashok, 29 Dec 2026)

- **One "Needs, wants and saved".** Tabs for each month and a usual one confused. The server names the month to show (`shownMonth`): the running one once its income is in, else the last whole one.
- **Food is a want, groceries are a need.** Basic meals come with the user's lodging, so eating out and orders are wants. Groceries are recognised by words in the category or the entry's name. An entry not named that way counts as a want.
- **The emergency fund is always shown**, in its own section, and moves with the user's months:
  - A month to cover is the median spending of the last three whole months, but never more than their median income.
  - Months to keep: 3, or 6 when income is uneven. One more when income fell by 10% or more, one more when spending rose by 10% or more (four whole months needed to tell).
  - It gets 10% of income every month until it is full, before dated goals and loans. When a month does not leave that much, the section says how much it needs.
  - Before the first whole month it is sized by the month's own salary.
- **Cards.** When less than 20% is saved and wants are paid by card, the first step says how much less to put on cards: what is missing up to 20%, but at most half of those wants. Only then is another want trimmed, for what is still missing.
- **Investments logged in Transactions** open to those entries (`details.logged`). The form to set today's value is behind a link inside.
- Past months whose salary was never logged use the month's own income for the pattern, and months without spending are left out as missing data.
- These are new fields only, so Android 1.13.1 keeps working. It still lists the emergency fund among the next steps; newer apps leave it out there.

## Consequences

- The sums live in `packages/engine/src/balanceSheet.js` and `moneyPlan.js` behind `GET /api/v1/wealth`; both apps only draw them. The server must be live before an Android release with this screen.
- The server creates the `holdings` table when it starts.
- Values are as fresh as the last edit. There are no live prices.
- Thresholds are in `PLAN_RULES`. They are general rules, not advice for one person.
