# SMS & Email Transaction Capture: Plan

Status: Phase 0 (server) built: ADR 0078, `detections`/`user_banks`/`capture_tokens`, `/api/v1/detections` + `/api/v1/capture`. Changes from section 4: bank list is a file (`apps/server/src/capture/senders.json`), not a table; `detection_rules` waits for Phase 4 and `gmail_connections` for Phase 3.

Phase 1 (Android) built: `apps/mobile/android/app/src/main/kotlin/.../capture` (Kotlin parser `AlertParser.kt` checked against the same corpus by `src/test/.../AlertParserTest.kt`, native SQLite queue, notification + action receiver, WorkManager send), `src/sms` (SmsReceiver, catch-up scan, discovery) and `src/nosms` flavors, Flutter `Settings > Bank SMS` setup and `Detected transactions` inbox. Differences from the plan: WorkManager sends are normal (not expedited) jobs, so Android < 12 needs no foreground notification; the notification has two category buttons plus an "Other…" reply box (type a category, a note, or "ignore"), and Ignore is in the inbox, because Android shows at most three buttons; the in-app sheet for a message that arrives while the app is open (C-30), the daily digest and StrictMode/Perfetto checks are not built yet.

Phase 3 (Gmail) built in a smaller form: read-only access, no label, filter or push. See ADR 0095 for what differs from section E.

## 1. What we are building

1. **SMS capture (Android).** When a bank SMS for a debit or credit arrives, the
   phone reads it, works out the amount, direction, account and merchant, and
   shows a notification with action buttons ("Food", "Bills", "Ignore") and an
   inline reply box. One tap or a short reply logs it. The app is never opened.
2. **Email capture (optional), through Gmail sign-in.** The user signs in with
   Google once; the server is told by Gmail when a bank alert arrives and runs
   the same detection on it, so iOS, the web app and missed SMS are covered.
4. **Lightweight above all.** The user has just paid and is in a hurry. Capture
   must never slow the phone, delay the payment app, or open anything. Section 3a
   sets hard limits for this.
3. **One inbox.** Both sources feed one server-side list of **Detected
   Transactions**. Nothing reaches the ledger until the user confirms it (or an
   auto-log rule the user created confirms it). Anything not answered from the
   notification waits in that inbox in the app and on the web.

## 2. How it fits what exists

| Existing piece | How capture uses it |
|---|---|
| `transactions` table (amount in minor units, `origin`, `accountId`, `refundTargetTransactionId`, `transferId`, `personFundId`) | A confirmed detection becomes a normal transaction. A new origin is **not** needed; a nullable `detectionId` link is enough. |
| `accounts.institution` + `accounts.accountNumberMasked` | Matches "A/c XX1234" / "Card XX5678" in the message to an account. |
| ADR 0052 / 0071: server is the only place balances are computed; phone captures spend, income, mark-paid in an outbox | A quick reply made offline goes into the existing outbox (`OutboxKind.spend` / `income` / `markPaid`). The phone still never moves balances itself. |
| `Idempotency-Key` middleware (keys kept 7 days) | Used for each send. Not enough on its own for dedupe (7 days, per request): a durable fingerprint is added (see C-10). |
| `category_suggest.dart` + `entry_memory.dart` | Pick the two categories offered as buttons. |
| Planned/due transactions, Transfers, Card accounts (ADR 0070), Held & Lent (ADR 0069), refund mapping | A detection is matched against these first, so it becomes "Mark Rent paid?" or "Transfer HDFC → Card?" instead of a new spot spend. |
| Gemini adapter (`apps/server/src/ai`) | Optional, opt-in fallback parser for messages the rules can't read, with the text redacted first. |
| Vercel cron (daily) | Gmail watch renewal and inbox clean-up. |

## 3. Architecture

```
Android phone                                   Server (Vercel + Postgres)
─────────────                                   ──────────────────────────
SMS_RECEIVED ─► Kotlin SmsReceiver              POST /api/v1/detections  (idempotent, fingerprint-unique)
                 │ filter: bank sender? txn words?      │
                 │ drop OTP / promo / balance-only      ▼
                 ▼                               detections table (pending / confirmed / ignored / merged)
              Parser (rules, on device)                 │  matcher: planned-due, transfer pair,
                 │                                      │  refund, card bill, salary, lent-repaid
                 ▼                                      ▼
              Native queue (Room/SQLite) ──WorkManager──► confirm → LedgerService creates transaction
                 │
                 ▼
              Notification: [Food] [Bills] [Ignore] + reply box
                 │ action handled natively (no Flutter engine needed)
                 ▼
              Native queue marks answer → WorkManager sends

Email:  bank email ─► Gmail (label "Bank Alerts" via user's filter)
                      ─► users.watch on that label → Pub/Sub push ─► POST /gmail/push
                      ─► history.list since stored historyId ─► messages.get (only new, only that label)
                      ─► same parser (server copy) ─► detections
```

Why native Kotlin for the receiver and the notification actions: when the app is
killed there is no Flutter engine running. Starting one in a background isolate
for every SMS is slow, uses battery, and plugins (secure storage, shared prefs)
behave differently across isolates. The Kotlin side stays small: filter, parse,
queue, notify, send. Flutter reads the same queue through a MethodChannel when
the app is open.

## 3a. Lightweight by design (no hang, no lag)

The moment that matters: the user pays in a UPI app, the bank SMS arrives a
second later, and they are already walking away. Capture must cost them nothing.

**Rules**

1. **No Flutter in the background.** The receiver and the notification actions
   are plain Kotlin. Starting a Flutter engine takes about 0.5–2 s and 30–60 MB of
   RAM on a low-end phone; that's the main thing that would cause lag, so it is never done
   for capture.
2. **The receiver does almost nothing.** In `onReceive`: check the sender against
   an in-memory set (O(1)); if not a bank, return. Check transaction words; if not,
   return. Run precompiled regexes, then `goAsync()` to write one row and post the
   notification off the main thread. No network, no AI, no file scanning in the
   receiver. Non-bank SMS (most messages) exit in microseconds.
3. **No network until later.** Sending to the server is a WorkManager
   **expedited** job with a network constraint. It runs when the system allows,
   batches everything waiting, and retries with backoff. A slow network never
   delays the notification or the tap.
4. **A tap never opens anything.** Action buttons go to a `BroadcastReceiver`,
   not an Activity. It writes the answer locally, replaces the notification with
   "Logged as Food ✓" (auto-dismiss after 2 s), and queues the send. Only tapping
   the notification body opens the small entry sheet, and only if the user wants it.
5. **No interrupting the payment app.** No full-screen intent, no activity
   launch, no vibration pattern longer than default. Notification channel
   importance "default" (heads-up optional in settings). Whether a payment app
   is in front can't be detected reliably, so the user picks "silent" or "normal"
   in setup instead.
6. **No always-on service.** No foreground service, no wake locks of our own,
   no polling. The system wakes the receiver for SMS; WorkManager handles the rest.
7. **Catch-up scan is cheap and late.** It queries the SMS provider with
   `_id > checkpoint AND address IN (known senders)`, limit 200, on a background
   worker. On app open it starts 5 s after the first frame, never on the UI thread.
   The periodic run is every 6 h with "battery not low".
8. **Parser data loaded once.** Templates are one small JSON file (target
   < 50 KB) kept on disk, loaded lazily into memory on first bank SMS, refreshed
   at most once a day by WorkManager when on Wi-Fi or charging.
9. **Heavy work lives on the server.** Matching (planned bills, transfers,
   refunds) runs when the detection is inserted, not on the phone. Confirm is a
   single write.
10. **Small footprint.** No new Flutter plugins for capture. Native deps limited
    to `androidx.work` (and `androidx.core` for notifications). Storage: one
    SQLite table in the app's private storage; confirmed rows older than 7 days
    are deleted from the phone.

**Budgets (checked on a low-end phone, e.g. 3 GB RAM Android 11)**

| What | Limit |
|---|---|
| `onReceive` for a non-bank SMS | < 5 ms |
| `onReceive` → notification shown, bank SMS (p95) | < 150 ms |
| Action tap → notification updated (p95), after unlock | < 100 ms |
| Extra RAM while idle | 0 (no service running) |
| Catch-up scan, 200 messages | < 1 s, background thread |
| Battery: background work per day | ≤ 4 periodic runs + 1 send per detection |
| APK size increase | < 300 KB |

**How it is checked:** `StrictMode` (disk/network on main thread → crash in
debug builds), `Trace` sections around receiver and action handling read with
Perfetto, and a release-build test on the low-end phone in the Phase 1 device
pass: receive 20 bank SMS in a burst while a UPI app is open; the UPI app must
not stutter and every notification must appear within the limit.

## 3b. Build setup: sideload now, Play-ready later

Decided 2026-12-11: ship by sideloaded APK only for now; the app must be able to
move to Play later without restructuring.

- **Android product flavors from day one**, same `applicationId`:
  - `sms` (built and released now): its own `src/sms/AndroidManifest.xml` holds
    `RECEIVE_SMS`, `READ_SMS` and the `SmsReceiver`; its own `src/sms/kotlin`
    holds the receiver and catch-up scan.
  - `nosms` (exists, not released): no SMS permissions or SMS code. Until Play
    work starts it captures from Gmail only; the notification listener (C-4) is
    added in Phase 5.
- **Everything else is shared** (`src/main`): parser, native queue, notification
  and action handling, WorkManager send, capture token. The SMS part only
  *feeds* the shared pipeline, so dropping it is a manifest/flavor switch.
- Dart checks one flag from a MethodChannel (`capture.smsAvailable`) to show or
  hide SMS setup and bank discovery; no `if (flavor)` spread through the UI.
- `release-apk` workflow builds `flutter build apk --flavor sms --release`. CI
  also builds `nosms` so it can't rot.
- Signing: keep the current release key safe and unchanged; it becomes the Play
  upload key later (C-1a).
- The disclosure screen, privacy policy and data-safety wording in section 5a
  are written in Phase 1 anyway (the disclosure screen is good practice for
  sideload users too), so the Play switch adds no new UX.

## 3c. Bank discovery: find the user's banks from their SMS

First-run capture setup doesn't ask "which bank do you use?". It reads the SMS
inbox, finds the banks that actually send this user transaction alerts, and
asks the user to confirm them.

**Flow**

1. User grants SMS permission (after the disclosure screen).
2. **Scan** (background thread, progress shown): query the SMS inbox for the
   last 90 days, newest first, at most 5,000 messages, projection `address`,
   `date`, `body` only. Body is read only for senders that pass step 3.
3. **Sender filter:** normalise the sender (strip the 2-letter operator/circle
   prefix and `-S`/`-T` suffix of Indian DLT headers, e.g. `VM-HDFCBK-S` →
   `HDFCBK`). Skip personal numbers (all digits) right away.
4. **Classify each remaining sender:**
   - Known bank: header is in the `capture_senders` seed list → bank name known.
   - Unknown but bank-like: at least 2 messages that pass the transaction filter
     (C-8: transaction verb + amount + no OTP/promo words). Listed as "Unknown
     sender `XYZBNK`", the user names it.
   - Neither → ignored, nothing kept.
5. **Collect per bank:** count of debit/credit messages, the distinct account and
   card last-4s seen, date of the latest one. No message text is kept.
6. **Confirm screen:**
   > We found these banks in your messages
   > ☑ HDFC Bank: A/c XX1234, Card XX5678 · 38 transactions in 90 days
   > ☑ SBI: A/c XX9012 · 12 transactions
   > ☐ Unknown sender `ABCBNK`: 3 transactions · [Name it]
   Each account/card row has: **Link to** an existing app account (pre-selected
   when `institution` + `accountNumberMasked` match), **Create account**, or
   **Skip**. Unchecked banks are never tracked.
7. **Save:** confirmed banks go to the server (`POST /capture/banks`, bank code,
   sender headers, last-4s, linked account ids; no message text). The phone
   keeps the confirmed sender set in memory for the receiver's O(1) check
   (section 3a rule 2). The same list feeds the Gmail filter's bank domains in
   section E, so the user picks banks once.

**Discovery conflicts and fixes**

| Problem | Fix |
|---|---|
| Inbox has tens of thousands of SMS; scan could lag the phone | Capped at 90 days / 5,000 messages, background thread, cursor read in pages of 500, bodies read only for bank-like senders. Target < 3 s on a low-end phone; a progress bar, and the user can leave the screen. |
| Scan would import 90 days of old transactions and double count what's already logged | Discovery only **finds banks**. It never creates detections or transactions. Capture starts from "now". (Importing history is a possible later feature with its own duplicate checks.) |
| One bank uses several sender ids (`SBIINB`, `SBIUPI`, `ATMSBI`, `CBSSBI`) | Seed list maps many headers to one bank code; all are saved under that bank. |
| Same last-4 at two banks | Accounts are keyed by bank code + last-4, never last-4 alone (C-17). |
| Wallets, card issuers, payment apps and brokers also send "debited" SMS (Paytm, Amazon Pay, OneCard, Zerodha) | Shown in the same list with their type (wallet / card / other) so the user decides; never auto-checked unless they are a bank or card issuer in the seed list. |
| Bank-like senders that aren't banks (shops, telcos: "Rs 299 recharge successful") | Need ≥ 2 messages with an account or card last-4 to be listed; unknown ones are unchecked by default. |
| Inbox was cleared or the phone is new: nothing found | Screen says so and offers "Pick from list" (the seed list) or "Add later". The receiver's new-bank prompt (next row) fills it in over time. |
| A new bank starts sending later | Receiver sees a transaction-like SMS from an unconfirmed bank-like sender → one notification "New bank found: Axis Bank (A/c XX3456). Track it?" [Track] [Ignore]. The message is kept as a pending detection if Track is chosen; Ignore adds the sender to an ignore list. |
| User wants to change choices later | Capture settings → "Banks" lists confirmed and ignored senders; "Scan again" reruns discovery. |
| Privacy: the scan reads personal SMS | Bodies are read only for bank-like senders; nothing but bank code, sender headers, last-4s and counts leaves the phone. Same promise as the Play disclosure. |

## 4. Data model (server)

```
detections
  id uuid pk
  user_id uuid fk
  source text            -- 'sms' | 'gmail' | 'notification'
  fingerprint text       -- see C-10; UNIQUE (user_id, fingerprint)
  direction text         -- 'debit' | 'credit'
  amount bigint          -- minor units, positive
  currency text          -- 'INR' unless the message says otherwise
  txn_date text          -- date from the message text; falls back to received date
  received_at timestamptz
  account_id uuid null   -- resolved account
  account_hint text      -- 'HDFCBK:1234' when no account matched yet
  counterparty text      -- merchant / VPA / payee, cleaned
  reference text null    -- UPI RRN / txn ref
  kind_guess text        -- 'spend' | 'income' | 'refund' | 'transfer_out' | 'transfer_in' | 'card_spend' | 'card_payment' | 'atm' | 'mandate_notice'
  match jsonb null       -- best match: {type:'planned', transactionId}, {type:'transfer_pair', detectionId}, ...
  status text            -- 'pending' | 'confirmed' | 'ignored' | 'merged' | 'expired'
  transaction_id uuid null
  snippet text           -- redacted (see C-24), max 160 chars, for "what was this?"
  parser_version text
  created_at, updated_at

detection_rules          -- user's "always do this" choices
  user_id, match_counterparty, match_account_id, action ('auto_category' | 'auto_log' | 'ignore'), category

user_banks               -- banks the user confirmed in discovery (section 3c)
  user_id, bank_code, sender_headers text[], status ('tracked' | 'ignored'),
  confirmed_at; account links live on accounts (institution + accountNumberMasked)

capture_senders          -- server-maintained, shipped to phones as data
  bank_code, sms_sender_ids text[], email_domains text[], template_set_version

gmail_connections        -- one per user
  user_id uuid pk fk
  google_email text
  refresh_token_enc bytea   -- encrypted with a server key (env var), never returned to clients
  label_id text             -- the "Bank Alerts" label watched
  history_id text           -- last processed point
  watch_expires_at timestamptz
  status text               -- 'active' | 'broken' | 'revoked'
```

New endpoints (all under the existing auth middleware):
`POST /detections` (batch, idempotent), `GET /detections?status=pending`,
`POST /detections/:id/confirm` (body: category, account, note, or match choice),
`POST /detections/:id/ignore`, `POST /detections/:id/merge`,
`GET /capture/templates` (parser data), `GET`/`POST /capture/banks` (discovery result), `GET /gmail/connect` (starts Google
sign-in), `GET /gmail/callback`, `DELETE /gmail` (disconnect + revoke),
`POST /gmail/push` (Pub/Sub webhook, verified by Google's signed token).

## 5. Conflicts, failure scenarios and solutions

Each item: **what goes wrong** → **solution**.

### A. Platform and permissions

**C-1. Google Play restricts `READ_SMS` / `RECEIVE_SMS`** (decided 2026-12-11:
plan for Play). Play's SMS policy lists "SMS-based money management" (apps that
track and manage budget) as an allowed use for apps that are not the default SMS
app, but only as a *temporary exception*, subject to review, when SMS is core
functionality and "there's currently no alternative method". Rejection is a
real possibility. (Source: Play Console Help, "Use of SMS or Call Log
permission groups", answer 10208820, read 2026-12-11.)
→ Two build flavors, same `applicationId` (set up now, see section 3b; only `sms` is released while sideloading):
- **`sms`**: SMS receiver + catch-up scan. Shipped as the sideloaded APK
  (today's `release-apk` workflow) and submitted to Play.
- **`nosms`**: no SMS permissions in the manifest at all; capture comes from
  the notification listener (C-4) and Gmail (section E). Shipped to Play only if
  the `sms` submission is refused or the exception is later withdrawn.
Both flavors share all Dart code; only the Android manifest and the Kotlin
receiver differ. Section 5a lists what the Play submission needs.

**C-1a. Same app installed from two places.** A sideloaded APK and the Play
build are signed with different keys, so Android refuses to update one with the
other.
→ Keep the existing sideload key as the **upload key** and let Play App Signing
hold the app signing key; tell sideload users once to uninstall and install
from Play. Nothing is lost: transactions and detections live on the server.
Before uninstalling, the app flushes the native queue and outbox (a "Ready to
switch" check in settings shows 0 waiting).

**C-1b. Play builds aren't affected by "restricted settings"** (C-2), but
sideloaded ones are. Setup screens check the installer
(`getInstallSourceInfo`) and only show the restricted-settings steps for
sideloaded installs.

**C-2. Android 13+ "restricted settings" for sideloaded apps.** For apps
installed outside a store, Android greys out some sensitive permissions (the
notification listener for sure; on newer versions possibly SMS too) until the
user turns on "Allow restricted settings" in App info.
→ The setup screen detects a denied or greyed-out permission and shows the exact
steps with a button that opens App info. Re-check the state each time the app
starts and show a "Capture is off" banner instead of failing silently.

**C-3. iOS has no API to read SMS.**
→ iOS uses email capture (section E). Optional later: an iOS Shortcuts
"Message contains 'debited'" automation that passes the text to an App Intent
which posts a detection. Mark iOS SMS as "best effort, not guaranteed".

**C-4. Some banks now send RCS or app push instead of SMS.** RCS business
messages do not fire `SMS_RECEIVED`.
→ Optional fallback: a `NotificationListenerService` that reads notifications
from the Messages app and from a user-picked list of bank apps, through the same
parser. Off by default (it sees every notification of those apps), with its own
consent screen.

**C-5. `POST_NOTIFICATIONS` (Android 13+) refused.** Detections arrive but the
user never sees the prompt.
→ Detections are still queued and synced; the app shows a count badge and
the inbox. Setup asks for both permissions together and explains why.

**C-6. OEM battery killers (Xiaomi, Oppo, Vivo, Realme, OnePlus) block the
receiver or WorkManager after the app is swiped away.** `SMS_RECEIVED` is exempt
from Android's implicit-broadcast limits, but OEM "autostart" settings still
block it.
→ (a) **Catch-up scan:** on every app open and on a 6-hourly WorkManager job,
read the SMS inbox since the last processed message id (`READ_SMS`) and process
anything missed. The receiver is the fast path; the scan guarantees nothing is
lost. (b) Setup links to the OEM's autostart / battery page (per-manufacturer
intents, with a generic fallback). (c) The app shows "last capture check:
2 h ago" so a silent failure is visible.

**C-7. Dual SIM and multi-part SMS.** Long bank SMS arrive in parts; dual SIM
gives two subscription ids.
→ Join PDUs by `getMessagesFromIntent` (Android already assembles parts in one
broadcast); ignore the SIM slot. The catch-up scan reads the assembled message
from the inbox, so a part dropped by the receiver is fixed there.

### B. Detecting and parsing

**C-8. Non-transaction bank SMS look like transactions:** OTPs ("OTP for txn of
Rs 500"), promos ("pre-approved loan of Rs 5,00,000"), balance alerts, statement
ready, mandate set-up, "payment due".
→ Two-stage filter on the phone: (1) sender must be a known bank sender id
(Indian DLT headers like `VM-HDFCBK`, `AX-ICICIT`, with the 2-letter prefix and
`-S`/`-T` suffix stripped) or a user-added one; (2) the text must contain a
completed-transaction verb (`debited`, `credited`, `spent`, `withdrawn`,
`sent`, `received`, `paid`) **and** must not match exclusion patterns (`OTP`,
`one time password`, `pre-approved`, `offer`, `eligible`, `will be debited`,
`is due`, `declined`, `failed`). Unit tests with a real (anonymised) message
corpus, including negatives.

**C-9. Every bank formats differently, and banks change templates without
notice.**
→ Generic extractors first (amount: `(?:Rs\.?|INR|₹)\s?([\d,]+(?:\.\d{1,2})?)`;
account: `(?:A/c|Acct|Card)\s*(?:no\.?)?\s*[X*]+(\d{3,4})`; UPI ref:
`(?:UPI|Ref|RRN)[^\d]{0,10}(\d{9,12})`; date: several formats), then per-bank
templates as **data** fetched from `GET /capture/templates`, so a fix ships
without an app release. When the filter says "transaction" but extraction is
incomplete, still notify ("Looks like a ₹ transaction: log it?") with what was
found, and count the failure on the phone (no text sent) so broken templates
show up. Optional, opt-in: send the redacted text to the server AI parser.

**C-10. The same transaction is detected more than once:** SMS receiver +
catch-up scan; SMS + email; two phones on one account; app reinstall re-scanning
old SMS; one retried request; the bank sending the SMS twice.
→ **Fingerprint** = hash of `(user, direction, amount, account last4 or bank,
reference if present else txn_date + counterparty)`. `UNIQUE (user_id,
fingerprint)` on the server: a second insert returns the existing row (no
error). Cross-source merge when no reference: same amount + direction + account
within ±10 minutes (SMS vs email) → the later one is stored as `merged` into the
earlier. The idempotency key per send is still used, but the fingerprint is
what makes dedupe permanent beyond 7 days.

**C-11. Two genuine transactions with the same amount, same merchant, same
day** (two coffees) get merged by mistake.
→ Merge only when a reference number matches, or when the sources differ (SMS
vs email) and they are within the time window. Two SMS from the same source
without a reference are never merged; their fingerprints include the SMS
timestamp to the minute.

**C-12. The user already entered it by hand** before or after the SMS arrives.
→ Matcher checks successful transactions on the same account, same amount,
date ±1 day, created in the last 48 h. If found, the notification says "Already
logged as 'Lunch'? [Yes, same] [No, new]" and "Yes" marks the detection
`merged`. When the user adds a manual entry that matches a pending detection,
the entry form offers to link it.

**C-13. Message date vs received date.** SMS can arrive hours late; a txn on
the 31st can arrive on the 1st, after a salary cycle boundary.
→ Use the date in the text when there is one; otherwise the received date. The
transaction is created with that date, so the existing cycle logic places it.
Notify with the date when it differs from today.

**C-14. Foreign currency card spends** ("USD 20.00 spent on Card XX5678"). The
₹ amount is unknown until the statement.
→ Store currency on the detection. The prompt asks for the ₹ amount (reply box)
or offers "Log later" (stays pending). Never convert at a guessed rate.

**C-15. Pre-authorisations and changed amounts** (fuel, hotels, cabs: Rs 2,000
held, Rs 1,340 charged; or "reversed").
→ Recognise `reversal`, `reversed`, `refund` words → credit detection with
`kind_guess = refund`, matched to the earlier debit (same account, reference or
amount) and offered as "Reverse 'Fuel' (₹2,000)?". Holds ("blocked",
"authorised") are logged as normal but tagged so the matching reversal is found.

**C-16. Mandate pre-debit notices** ("Rs 499 will be debited on 15-12 for
Netflix"). Not a transaction yet.
→ Excluded by the filter (C-8). Optional later: offer "Add as planned bill?"
if no planned transaction matches.

### C. Mapping to the domain model

**C-17. Which account?** The message gives only "XX1234" and a sender.
→ Match `bank code + last4` against `accounts.institution` +
`accountNumberMasked`. No match → the first prompt asks "Which account is HDFC
XX1234?" once, and the answer is saved (sets `accountNumberMasked` if empty).
Two accounts with the same last4 at different banks are told apart by the bank
code from the sender. Archived accounts are excluded.

**C-18. Transfers between the user's own accounts produce two messages** (debit
SMS from bank A, credit SMS from bank B, or a wallet top-up). Logging them as a
spend plus an income would count money twice.
→ Matcher pairs a debit and a credit of the same amount on two of the user's
accounts within 30 minutes (the reference often matches too) and offers
"Transfer HDFC → SBI?" Confirm creates one Transfer (ADR 0067). If only one side
is known (the other account isn't tracked), the prompt offers "Transfer to …" or
"Spend". Self-UPI to own VPA, ATM withdrawals (bank → cash account) and wallet
top-ups use the same path.

**C-19. Credit card swipes vs card bill payments** (ADR 0070). "Spent Rs 800 on
Card XX5678" is a Card Swipe on the card account, not a bank debit; "Payment of
Rs 12,000 received towards Card XX5678" plus the bank debit is a Card Bill
Payment.
→ `kind_guess = card_spend` posts a spend on the card account. A card
payment credit is paired with the bank debit like C-18 and confirmed as a
bill payment transfer.

**C-20. A debit is really a planned / due bill** (rent, EMI, SIP, subscription).
Logging it as a new spot spend leaves the planned one still due (double count in
the plan).
→ Matcher checks planned transactions due within ±5 days, amount within ±2 %
(or exact for fixed), same account or counterparty memory. Notification: "Mark
'Rent' paid (₹18,000)? [Mark paid] [New spend] [Ignore]". Uses the existing
mark-paid write (already an outbox kind).

**C-21. A credit can be many things:** salary, refund, someone repaying a loan
(Held & Lent), money held for someone, a transfer in, interest, cashback.
→ Matcher order: salary template amount/date window → refund for a recent debit
from the same counterparty → open lent-out fund for that person (VPA/name
memory) → transfer pair → otherwise income. Buttons show the top two guesses +
"Other"; the reply box accepts a category or a person's name.

**C-22. Unknown or "Other" counterparties** (VPA `q123456@ybl`, "UPI/DR/4031...").
→ Clean names (strip UPI prefixes, map known VPA handles to merchant names via
the templates data), and remember the user's category per counterparty in
`detection_rules` (`auto_category`). After the user picks the same category
three times for the same counterparty, offer "Always log as Food without
asking?" (`auto_log`), which can be undone in settings.

### D. The quick prompt (no app opening)

**C-23. Android notifications allow at most 3 action buttons.**
→ Two predicted categories (or a match action like "Mark paid") + "Ignore".
The inline reply (`RemoteInput`) takes free text: a category, a note, or
"food lunch with ravi". Tapping the notification body opens a small bottom-sheet
activity (translucent, not the full app) for the full form.

**C-24. Privacy on the lock screen and in transit.** Amounts and merchants on a
lock screen; SMS text can contain OTPs and personal data.
→ Notification `VISIBILITY_PRIVATE` with a public version ("New transaction
detected"). Actions use `setAuthenticationRequired(true)` (Android 12+)
always (decided 2026-12-11; no opt-out in v1). Android 11 and older lack that API: the action receiver checks `KeyguardManager.isKeyguardLocked()` and, if locked, keeps the detection pending and updates the notification to "Unlock to log", so nothing is logged from a locked phone on any version. OTP-like and non-transaction messages
never leave the phone and are never stored. The server receives parsed fields
only plus a **redacted** snippet (digits other than amount/last4 masked, max
160 chars). Raw SMS text is never uploaded. Respects the app lock: quick actions
with authentication required are covered by the system unlock.

**C-25. Notification flood** (ten SMS after a network gap, a shopping day).
→ Group notifications under one summary ("5 new transactions"), auto-log
`auto_log` rules silently, rate-limit to one sound per 2 minutes. More than 5
pending → one summary notification that opens the inbox.

**C-26. Unanswered prompts.** User swipes the notification away or ignores it.
→ Swipe-away = "later", not "ignore". It stays `pending` in the inbox. A daily
digest notification ("3 transactions to review") at a user-chosen time. After
30 days pending → `expired` (still visible under a filter, never auto-logged).

**C-27. Auth from a background action.** The JWT lives in
`flutter_secure_storage`; the native side must send without the Flutter engine,
and a long-lived JWT copied to native storage widens exposure.
→ At login the app asks the server for a **capture token**: a separate,
revocable device token scoped only to `/detections*`, stored in Android
Keystore-backed `EncryptedSharedPreferences`. Logout or "turn off capture"
revokes it server-side and wipes it. A 401 makes the native side stop sending
and keep the queue until the app re-issues a token.

**C-28. Offline when the user answers.** No network at the counter.
→ The answer is stored in the native queue and sent by WorkManager with a
`CONNECTED` constraint and backoff. The detection's fingerprint makes resend
safe. When the app opens, Flutter drains the native queue into the existing
outbox view so waiting entries show as "waiting" (ADR 0071 behaviour).

**C-29. Logged out, or another user logged in on the same phone.**
→ No capture when logged out (receiver checks the capture token exists). Each
queued item stores the owner id, like `OutboxEntry.owner`; on account switch
items of the other user are neither shown nor sent.

**C-30. App in foreground when an SMS arrives.**
→ Flutter shows an in-app sheet instead of the system notification (native
side checks a "foreground" flag set through the MethodChannel).

### E. Email capture through Gmail sign-in (optional)

Flow: in capture settings the user taps "Connect Gmail". The app opens the
browser at `GET /gmail/connect`; Google asks for consent; `GET /gmail/callback`
stores an encrypted refresh token. The server creates a Gmail label "Bank
Alerts" and a filter (from the bank domains the user picks) that applies it,
then calls `users.watch` on that label only. Gmail pushes a tiny notification
through Pub/Sub to `POST /gmail/push`; the server fetches only the new messages
under that label.

**C-31. `gmail.readonly` is a restricted scope.** A public app needs Google
verification plus a paid yearly security assessment; an app left in "Testing"
status gets refresh tokens that expire after 7 days, which would silently stop
capture every week.
→ This is a personal app: set the Google Cloud project to **In production, not
verified**. Limit: 100 users, and users see an "unverified app" warning once at
sign-in. Tokens then do not expire after 7 days. Ask for the smallest scopes
that work: `gmail.readonly` to read, plus `gmail.labels` and
`gmail.settings.basic` only for creating the label and filter (or skip those
two and ask the user to create the filter by hand, with copy-paste text). Going
public later means verification; record that as a known cost in the ADR.

**C-32. Holding a key to the user's whole mailbox.** A leaked refresh token
exposes every email.
→ Refresh token encrypted at rest (AES-GCM, key in a server env var, never in
the DB), never sent to any client, never logged. Code reads only messages that
carry the "Bank Alerts" label, and drops the body after parsing: only the
parsed fields and the redacted snippet are stored. "Disconnect Gmail" calls
Google's revoke endpoint and deletes the row. Also listed on the user's Google
account page, where they can revoke it themselves.

**C-33. Spoofed emails.** A fake "Rs 50,000 credited" mail could land in the
label if the filter matches by sender name only.
→ Accept only if the `From` domain is in `capture_senders` **and** Gmail's
`Authentication-Results` header shows DKIM pass for that domain. Failures are
stored `pending` with a "not verified" mark and never auto-logged. Same rule for
SMS: unknown senders are never auto-logged.

**C-34. HTML-only, image-only or PDF emails** (statements, password-protected PDFs).
→ Parse the text/plain part, else HTML stripped to text. Ignore attachments;
statements are not transaction alerts. Image-only alerts → unsupported, listed
per bank in `capture_senders`.

**C-35. The watch expires after 7 days; tokens get revoked; pushes get lost.**
→ Renew the watch in the existing daily Vercel cron. Each push only says
"something changed"; the server always reads `history.list` from the stored
`historyId`, so a lost or repeated push skips nothing and duplicates nothing.
If `historyId` is too old (404), fall back to listing the label for the last
3 days. On `invalid_grant` set status `broken` and show a "Reconnect Gmail"
banner in the app and on the web.

**C-36. Email arrives minutes after the SMS** (or before it).
→ Cross-source merge (C-10). If the SMS detection was already confirmed, the
email is stored `merged` silently: no second prompt and no second notification.
Email-only detections (iPhone, or no SMS) notify through the app's push only
when Phase 4 push exists; until then they wait in the inbox.

**C-37. Serverless limits and Pub/Sub retries.** Pub/Sub resends if the webhook
is slow; a burst could exceed one function's time.
→ Verify the Pub/Sub token, read history, fetch at most 20 messages, parse with
regex, insert with fingerprint dedupe, return 200, typically well under 2 s.
More than 20 → process the rest on the next push or the daily cron. No backfill
of old emails beyond 3 days.

**C-37a. Setup needs a Google Cloud project and Pub/Sub topic.**
→ One-time, documented in the ADR: create project, enable Gmail API, OAuth
client (web), Pub/Sub topic with `gmail-api-push@system.gserviceaccount.com` as
publisher, push subscription to `/api/v1/gmail/push` with an authenticated push
token. Env vars: client id/secret, token-encryption key, topic name.

### F. Server, data and lifecycle

**C-38. Detections confirmed into a closed / read-only review period** (ADR 0066).
→ Confirm uses the same `LedgerService` path and validations as a manual entry;
if the date's period is closed, it fails the same way and the prompt offers
"log with today's date" instead.

**C-39. Account deleted or archived while detections are pending.**
→ `account_id` set null on delete (FK `set null`); the prompt asks for the
account again.

**C-40. Balance drift.** SMS often carries "Avl Bal Rs 12,345". If the app's
balance differs, something was missed or mis-logged.
→ Out of scope for v1. Store the parsed balance on the detection so a later
"reconcile" feature can use it.

**C-41. Retention and deletion.** Users must be able to turn it all off and
erase it (India DPDP Act 2023).
→ "Turn off capture" revokes the capture token, disconnects Gmail (revoke + stop watch), and offers
"delete detected history". Ignored/expired detections are deleted after 90 days
by the daily cron; confirmed ones keep only the link from the transaction.

**C-42. Parser on two sides** (Kotlin for SMS, JS for email) drifting apart.
→ Rules are **data** (`GET /capture/templates`), the two engines are thin and
share one JSON test corpus in `packages/` that both test suites run.

**C-43. Testing on real phones.** Receivers, OEM killers and notification
actions don't show in Flutter widget tests.
→ Kotlin unit tests for filter/parser against the corpus; server tests for
dedupe/matcher; on-device pass per phase (`adb emu sms send` on the emulator,
a real phone with a real bank SMS for the OEM cases).

## 5a. Play Store release

Play's policy for these permissions has hard requirements. Each one, and what
satisfies it:

| Requirement | How it is met |
|---|---|
| SMS must be the app's core function, prominently described | Store listing title/short description lead with "logs your bank SMS automatically"; screenshots show the notification flow |
| Permissions Declaration Form in Play Console (re-submit whenever SMS use changes) | Filled in for "SMS-based money management"; be ready with a short screen recording of SMS → notification → logged, in case the form or reviewer asks |
| "No alternative method" | Explain in the form: Indian banks send transaction alerts by SMS first and often only by SMS; email is not sent by every bank and arrives later; the notification listener misses SMS when the Messages app groups or hides them |
| Prominent disclosure and consent (User Data policy) | Our own full-screen disclosure **before** the system permission dialog: what is read (bank SMS only), what leaves the phone (parsed amount, account last 4, merchant, redacted snippet), what never does (OTPs, personal SMS). "Agree" / "Not now" buttons; "Not now" leaves capture off |
| No sharing of non-financial or personal SMS | Already the design (C-8, C-24): non-bank SMS are dropped on the phone and never stored or sent |
| Privacy policy | A public privacy-policy page covering SMS, Gmail and deletion (C-41); linked in the listing and in the disclosure screen |
| Data safety form | Declares: financial info (transaction details) collected, encrypted in transit, user can request deletion; SMS content not shared with third parties |
| Target API level | Build with the target SDK Play requires at submission time |

**Gmail sign-in on Play.** A Play listing is public, so the 100-user
"unverified" limit (C-31) becomes a problem once more people install it.
→ The Play build shows "Connect Gmail" only to accounts on an allow-list (you
plus testers) until the Google OAuth app is verified. Verification for
`gmail.readonly` needs a yearly third-party security assessment, which costs
money; decide on it only if Play users want email capture. SMS capture doesn't
depend on it.

**Rollout.** Internal testing track first (no review delay for testers), then
closed testing, then production. Submit the declaration with the first
closed-testing release so a rejection is known before anyone relies on it.

## 6. Phases

| Phase | Scope | Done when |
|---|---|---|
| 0 | ADR 0078; `detections` + `detection_rules` tables; endpoints; fingerprint dedupe; message corpus + JS parser; capture token | Server tests pass: dedupe, merge, confirm → transaction |
| 1 | Android flavors `sms`/`nosms` (section 3b); disclosure screen; bank discovery + confirm screen (section 3c); SmsReceiver, filter, Kotlin parser, native queue, notification with actions + reply, WorkManager send, catch-up scan, setup screen, in-app inbox; StrictMode + Perfetto traces | On a real low-end phone: bank SMS → notification → tap → transaction on the server, app killed throughout, every budget in section 3a met; discovery finds the real banks on that phone in < 3 s |
| 2 | Matcher: planned/due → mark paid, transfer pairs, card swipe/payment, refunds/reversals, lent repaid, already-entered | Each match type has a server test and a device check |
| 3 | Gmail sign-in: Google Cloud setup, OAuth connect/callback, encrypted token, label + filter, watch + Pub/Sub push, history sync, DKIM check, daily watch renewal, reconnect banner, web inbox | Real HDFC alert email shows in inbox within a minute; same txn by SMS + email gives one detection; spoofed mail marked unverified; disconnect revokes the token |
| 4 (optional) | Auto-log rules, daily digest, push for email-only detections, iOS Shortcut | Per item |
| 5 (future, when going to Play) | Play Store: notification-listener capture (C-4) for `nosms`, disclosure screen, privacy policy page, Data safety + Permissions Declaration, Play App Signing with the current key as upload key, Gmail allow-list, internal → closed → production tracks | `sms` build approved on closed testing (or `nosms` live if refused); a sideload user moves to Play with nothing lost |

## 7. Decisions for the user

1. ~~Distribution~~ Decided 2026-12-11: sideload now; build set up so a Play release later is a flavor switch plus section 5a (sections 3b, 5a). Notification-listener capture (C-4) becomes required in Phase 5, as the `nosms` build's SMS replacement.
2. ~~Email route~~ Decided 2026-12-11: Gmail sign-in (section E).
3. ~~Lock-screen actions~~ Decided 2026-12-11: require unlock (C-24). No setting to turn it off in v1.
4. ~~First banks~~ Decided 2026-12-11: none hard-picked. Discovery (section 3c) finds them from the user's inbox and the user confirms. The parser test corpus is seeded from anonymised samples of the banks found on your phone.
