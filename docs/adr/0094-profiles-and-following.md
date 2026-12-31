# ADR 0094: Profiles and following

Date: 26 December 2026

## Context

People who lend to each other each keep their own Held & Lent records. They want to follow each other in the app, and for now a follow may expose one thing only: the money owed between the two of them.

## Decisions

- A profile is a name and a unique username, and is optional. People are found by the exact username only. There is no search, no suggestion list, and no lookup by email, which would tell who uses the app.
- A follow goes one way and does nothing until the followed person accepts it. Following back is a second follow. Either person can end it at any time.
- The follower sees the followed person's figures, not their own: `owedToYou` (from that person's `held` records) and `owedByYou` (from their `lent` records). Only settled entries count, and a record never goes below zero, as in Held & Lent.
- Person Funds hold a free-text name, so the app can't know who a record is about. The followed person switches on the records that are about a follower. The app never matches names by itself: a wrong match would show one person's debt to another.
- The answer to a follower holds the two totals and nothing else: no entries, dates, notes, balances, record names, user ids or emails. `profile_follow_api.test.js` pins this.
- Ending a follow deletes its marked records (`follow_records` cascades from `follows`), so following again later starts with nothing shown.
- Three tables, `profiles`, `follows` and `follow_records`, and no change to an existing one. They are added at start-up like the other schema syncs, with row level security on.
- 30 follow requests an hour per user, since each one tells whether a username exists.

## API

Every call answers the whole page: `{ profile, following, followers }`.

- `GET | PUT | DELETE /api/v1/profile`, with `{ name, handle }` on PUT
- `POST /api/v1/follows` `{ handle }`
- `POST /api/v1/follows/:id/accept`
- `PUT /api/v1/follows/:id/records` `{ personFundIds }`
- `DELETE /api/v1/follows/:id`: cancel, decline, unfollow or remove
