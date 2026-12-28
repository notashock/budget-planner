# 0098: A balance sheet on the Wealth tab, with next steps worked out by rules

Status: proposed (asked for by Ashok, 28 Dec 2026).

## Context

Ashok asked for the Goals screen to show their balance sheet (savings, assets, investments) and for suggestions, from their income and spending pattern and well-known personal finance ideas, on where money should go. The app knew accounts, cards and money held or lent, but not property, loans or what an investment is worth today.

## Decision

### Balance sheet

- The Goals tab becomes **Wealth**. Goals stay on it. A closed month's review still shows only its goals.
- A new table, `holdings`, keeps investments, assets and loans at the value the user last typed. Saving one moves no money.
- Money logged as invested in Transactions counts as an investment at the amount logged. A holding can say it includes that money, so it is not counted twice.
- Net worth = accounts + investments + assets + money lent, less loans, billed card dues, overdrawn accounts and money held for people. Unbilled card spending stays a notice only (ADR 0083).
- The total on Accounts and in Details counts only accounts and billed cards, so it is now labelled **Net cash**. Its sum has not changed.

### Next steps

Fixed rules, not a trained model. One person's few months are too little to train on, and each figure must be traceable to entries. The rules are common ground among personal finance writers, in our own words:

| Idea | Rule |
| --- | --- |
| Pay yourself first; own things that pay you | Investing is set aside from income before goals; a holding records what it pays a month |
| Half on needs, up to 30% on wants, at least 20% kept | The usual month is measured against 50/30/20 |
| A cushion before risk | One month of needs in reserve first, then 3 months (6 if income is uneven) |
| Costly debt before investing | Loans at 10% a year or more are paid first, dearest first |

- The usual month is the median of the last six whole months, so one odd month does not move it. When income is uneven, the plan uses the leaner half of the months.
- Order: trim the largest want when less than 20% of income is kept, cover what is overdue, starter reserve, costly loans, full reserve, invest, goals.
- Nothing is suggested before one whole month is recorded.
- No product, fund or return is named or promised. Rich Dad Poor Dad's bolder advice (borrowing to invest, dismissing savings and retirement plans) is left out: [advisers dispute it](https://www.investmentnews.com/guides/rich-dad-poor-dad-in-the-context-of-modern-financial-advice/263252).

## Consequences

- The sums live in `packages/engine/src/balanceSheet.js` and `moneyPlan.js` behind `GET /api/v1/wealth`; both apps only draw them. The server must be live before an Android release with this screen.
- The server creates the `holdings` table when it starts.
- Values are as fresh as the last edit. There are no live prices.
- Thresholds are in `PLAN_RULES`. They are general rules, not advice for one person.
