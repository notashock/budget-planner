# 0081: Sign Out Everywhere

## Context
A login is a signed token (14 days, renewed while in use) in the web cookie or on the phone. The server
keeps no list of logins, so signing out only made one device forget its token. A
token on a lost phone, or a copied one, worked until it expired.

## Decision
1. **A number per user.** `users.session_version` starts at 0 and every new login
   carries the current value. `POST /api/auth/logout-everywhere` raises it by one,
   so every earlier login stops matching.
2. **Checked once per request**, by `rejectCancelledLogins` in front of the `/api`
   routes and of the idempotency replay. It costs one read by primary key, with no
   cache, so a cancelled login stops at its next request on every server instance.
3. **This device is signed out too.** The button does what its name says, and the
   user sees that it worked.
4. **Capture tokens are revoked in the same transaction.** Each has its own row
   (ADR 0078) and does not carry the number.
5. **A login without the number counts as 0**, so nobody is signed out by the upgrade.
6. **A failed check answers 500, never 401**, because the apps sign out on a 401.

## Consequences
- One more small query on each signed-in request.
- All or nothing: there is no list of devices to cancel one by one.
- A lost phone that stays offline still shows what it had saved. Its login is
  refused as soon as it reaches the server.
- Code that signs a full login must put `sessionVersion` in the token.
