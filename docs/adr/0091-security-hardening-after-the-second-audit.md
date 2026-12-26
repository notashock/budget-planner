# ADR 0091: Security hardening after the second audit

Date: 25 December 2026

## Decisions

- The web app gets its login only as the httpOnly cookie. Sign-in and sign-up leave the token out of the answer when the request carries `X-Requested-With`, which only the web app sends. The mobile app still gets it.
- A Vercel preview follows production rules (`isProductionEnv` in `config.js`): anyone can open one, and it uses the live database.
- Failed queries are logged through `utils/safeError.js`, without their values. Use it for any error that can come from the database.
- The daily job deletes every user's expired idempotency answers and ended rate limit counts.
- The assistant's limit counts per user, and the queue for place lookups is short, so one user can't use up either for everyone.
- Android backup and phone-to-phone copy are off. A new phone gets everything from the server on sign-in, except entries not sent yet.
- A released Android app signs in over https only, or to the device itself for USB testing.
- GitHub Actions are pinned to commits, because the release workflow holds the signing key. To update one, change the commit and keep the version comment.
