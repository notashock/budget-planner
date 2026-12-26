# ADR 0092: Email codes, password changes and a request limit per user

Date: 26 December 2026

## Decisions

- Sign-up, a forgotten password and a new email address are confirmed with a 6-digit code sent to that address. A code works once, for 10 minutes and 5 tries, and only its HMAC is stored (`services/emailCodes.js`, table `email_codes`).
- The answer is the same whether or not an address has an account, so nobody can find out who uses the app. The owner of an existing account gets an email that says so instead of a code.
- An email changes only once the code sent to the new address is entered. The old address is told.
- Changing or resetting the password ends every other login and the bank SMS capture of those phones. A phone that changes the password names its own capture token, which stays. A login that ends without a sign-out leaves capture and the unsent messages on the phone. The same user gets a new token on signing in again, and the app then reads the messages it missed; another user's sign-in wipes them. An explicit sign-out wipes them at once.
- A wrong current password or code answers 400, not 401, because both apps sign out on a 401.
- Codes go through SMTP, with Gmail as the default. A server without `SMTP_USER` and `SMTP_PASS` signs people up without a code, as before, and answers 503 for a reset or an email change.
- Accounts from before this change keep working with `email_verified_at` empty. The menu offers "Confirm email" until they do.
- Once email is on, an Android version from before this change can sign in but not create an account.
- A signed-in user can make 600 requests a minute per server instance (`middleware/userLimit.js`). It is counted in memory, so it adds no query to each request. It stops a runaway client, not a spread-out attack.
