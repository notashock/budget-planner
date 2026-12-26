# 0078: Detected Transactions from SMS and Email

## Context
Most spends are paid by UPI or card, and the bank sends an SMS (often also an
email) seconds later. Typing each one into the app is the main reason entries are
missed. The full design, with every failure case, is in
`docs/SMS_EMAIL_CAPTURE_PLAN.md`.

## Decision
1. **A Detected Transaction is a suggestion, not a transaction.** Bank SMS (Android)
   and bank emails (Gmail sign-in) become rows in `detections`. Nothing reaches
   the ledger, balances or Safe-to-Spend until the user confirms one. A confirm
   goes through the same `BudgetExecution` paths as a manual entry, so closed
   review periods, account ownership and the ledger trigger apply unchanged.
2. **Dedupe is permanent, by fingerprint.** The server computes a fingerprint
   from direction, amount, bank, account last-4 and the bank's reference number
   (or, without one, the date, counterparty and message minute). `UNIQUE
   (user_id, fingerprint)`: sending the same detection again returns the stored
   row. Idempotency keys (7 days) are not relied on for this.
3. **Cross-source merge.** An SMS and an email for the same transaction (same
   direction, amount and bank or account, different source, within 10 minutes)
   become one: the later row is stored as `merged` into the earlier one.
4. **Capture tokens.** The phone's background code authenticates with a separate,
   revocable token (`scope: capture`) that only the `/api/v1/detections` and
   `/api/v1/capture` routes accept. `requireAuth` refuses it, so a leaked capture
   token can't read or change the budget. Revoked tokens are refused at once.
5. **Raw message text never reaches the server.** The phone sends parsed fields
   and a redacted snippet (max 160 chars); the server redacts it again.
6. **Bank list is data.** Known bank sender ids and email domains live in
   `apps/server/src/capture/senders.json`, served at `GET /api/v1/capture/templates`,
   so fixes ship without an app release. The banks a user confirmed (found by
   scanning their SMS inbox on the phone) are stored in `user_banks`.

Not yet built (later phases of the plan): auto-log rules, matching to planned
bills / transfers / refunds, the Android side. Gmail sign-in: ADR 0095.

## Consequences
- Two new tables (`detections`, `user_banks`) plus `capture_tokens`.
- One more token type to keep out of `requireAuth`.
- Going public on Play later needs Google's SMS permission declaration and,
  for Gmail sign-in beyond 100 users, Google's OAuth verification.
