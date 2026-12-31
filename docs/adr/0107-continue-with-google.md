# 0107: Continue with Google

## Context
Ashok asked for Google as a second way to create an account and sign in, chosen by the person, giving
confirmed accounts, and for existing users to be able to connect it. Bank emails (ADR 0105) already
use Google, but only for the project's owner.

## Decision
1. **Next to email and password, not instead.** The same button is on Sign in and Create account.
   Google's page opens as a normal page (the browser on Android). No Google script runs in the app.
2. **Its own Google project and client** (`GOOGLE_SIGNIN_CLIENT_ID`, `GOOGLE_SIGNIN_CLIENT_SECRET`), asking
   only for `openid email`. Such a project can be open to everyone without review. Sharing one with
   Gmail would bring the Gmail permission's limits to sign-in. No Google token is kept.
3. **Google's `sub` is the identity**, never the email. `users.google_sub` is unique.
4. **An account with the same email is joined on its own only when both sides proved the inbox:**
   the account confirmed its email (ADR 0092) and Google runs the mailbox (a gmail.com address, or a
   Workspace one with `hd`). Such a person could reset the password anyway. Otherwise the account's
   password is asked for once. Without this, someone could register a stranger's address first and
   keep the password after the owner arrives through Google.
5. **New accounts only for addresses Google runs.** For others it is unknown who has the inbox now.
6. **Connecting while signed in** needs nothing more for the same address. Another address needs the
   password, because it is a new way in and a login left open must not be enough.
7. **The owner's inbox is told** whenever Google is connected to an existing account. A password reset
   also removes a Google account under another address.
8. **An account made with Google has no password** (`users.password_hash` is nullable). It can set one
   with an emailed code. Until then Google can't be disconnected and the email can't be changed.
9. **Whoever starts must finish** (PKCE). The starter keeps a secret, in an httpOnly cookie or in the
   Android app, and only its hash travels. A return link caught by another app, or sent to someone else,
   can't be used. Google receives the same hash and checks the secret too.
10. **Someone who signs in with Google isn't asked for the account again** when connecting bank emails.
    The permission itself is still asked for, on its own, by the Gmail client.

## Consequences
- Two nullable columns on `users`, and `password_hash` loses NOT NULL. They are added at server start.
  An older server can still sign in everyone who has a password.
- Hidden until both settings are present. Setup is in `docs/GOOGLE_SIGN_IN_SETUP.md`.
- The server must be deployed before the Android version that shows the button.
