# 0103: Detected SMS preselections learned from each user's answers

Status: proposed (asked for by Ashok, 30 Dec 2026).

## Context

A Detected card preselects how to log a bank alert: the account, spend or transfer (income or refund for a credit), the other account of a transfer, and the category. Only the category came from a model (ADR 0095). The account was the one picked last time for the same bank and digits, and the rest was a fixed default: a debit was a spend, a credit was income. When the user changed a preselection, nothing remembered it except the exact account.

## Decision

- A per-user naive Bayes model in `packages/engine/src/detectionModel.js` with three heads: **kind** (spend, transfer, income, refund), **account** and **other account** of a transfer. The category stays with the category model.
- Features: bank, bank and digits, card or account, payee words and 3-letter pieces, amount size (log scale), time of day (IST, four-hour blocks), and the transfer hints the parser found (transfer wording, the other account's digits).
- **Trained from the user's answers**: each confirmed detection with the entry it made, as that entry stands now, so a later edit of the entry also teaches. Last 500 answers. Recent answers count more (half after 90 days).
- **Changed preselections count double.** Training replays the answers oldest first, and before learning one the model makes the preselection the card would have shown. An answer that differs from it counts twice, and the payee's or digits' last answer replaces the old one at once.
- Order of trust per head: the last answer for the same payee (kind, other account) or the same bank and digits (account), then the counts when the model is sure enough. How sure is set from the model's own past guesses for this user: the lowest level where at least 70% were right (60% until there are 8 guesses).
- The account is only guessed for a bank the user has logged before. At ingest only the remembered account (same digits, logged before) is stored on the detection, so a guess never quietly becomes an account. The softer guesses go out as preselections only.
- `GET /api/v1/detections` adds `suggestedKind`, `suggestedAccountId` (when no account was matched) and `suggestedOtherAccountId` (when the kind is a transfer and the SMS named no account) to pending rows. `suggestedCategory` is only sent when the kind is a spend.
- Android preselects them on the card: the account rail, the transfer chip, Income or Refund on a credit, and the entry sheet's type. Every one can still be changed before logging.
- **Nothing is stored.** The model is rebuilt from the user's answers on each request, as in ADR 0095. No new columns or tables.

## Consequences

- No schema change, so merging doesn't touch the live database.
- The parser itself (what is read from the SMS text) is still rules, checked against `capture_corpus.json`: the model learns how to log an alert, not how to read it.
- The quick buttons on Android's SMS notification don't use these guesses yet.
- Tests use made-up payees; the repository is public, so real ones must never be used.
