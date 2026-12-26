# 0095: Bank emails through read-only Gmail

## Context
ADR 0078 planned a second source for Detected Transactions: bank alert emails. It covers
the web, phones without SMS capture, and SMS that never arrived. Ashok asked for it with
read permission only, and with a preview before anything is logged.

## Decision
1. **One permission: `gmail.readonly`.** The plan (section E) also asked for label and filter
   permissions and a Pub/Sub topic. Those change the mailbox or add setup, so they are left
   out. The server searches for the known banks' domains instead.
2. **Checked when it is looked at, and once a day.** Opening Detected transactions checks for
   new mail (at most every 30 seconds), and so does the daily cron. There is no push, so an email
   does not notify on its own.
3. **Only new mail.** Like SMS capture, it starts at the moment of connecting. Banks turned
   down in SMS setup are skipped here too.
4. **The bank must have signed it.** Gmail's own `Authentication-Results` has to show a DKIM or
   DMARC pass for the bank's domain. Anything else is dropped, so a forged "credited" email
   never reaches the list. (The plan stored those with a mark.)
5. **Same rules, different wrapping.** `capture/emailAlert.js` finds the alert inside the email,
   cuts the bank's standing text (which names OTPs, offers and due dates), rewrites email
   wording to SMS wording, and uses the shared parser. The Kotlin parser is unchanged.
6. **Same payment by SMS and email is one row**, as before. Two rows never merge when their
   UPI references differ, or when the first already has its email.
7. **The refresh token is encrypted** (AES-256-GCM, a key derived from `JWT_SECRET`, bound to the
   user) and never sent to a client. Disconnecting deletes it and revokes it at Google. Changing
   `JWT_SECRET` means connecting again.
8. **Whoever starts the connection must finish it.** The state is signed for one user for ten
   minutes. On the web the callback compares it with the login cookie. For Android the callback
   only opens `budgetplanner://gmail`, and the app finishes with its own login. Without this, a
   link made by one person could attach another person's mailbox to their account.
9. **The web gets the review list** (You > Detected transactions), which it did not have.

## Consequences
- New table `gmail_connections`. New settings `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; without
  them the feature is hidden. Setup is in `docs/GMAIL_SETUP.md`.
- `gmail.readonly` is a restricted scope. Opening it to the public needs Google's verification
  and a security assessment. Google's "Personal use" audience avoids that for the project owner only.
- Bank wording was written from the banks' usual formats, not from real emails, and needs a check
  against real ones. An email the rules can't read is skipped silently.
