# 0106: A wider SMS parser, and learning from whole payments

## Context
Ashok asked for the SMS parser to find the bank, amount and note by itself, and for the category
to be learned from what the user picks "and all the combinations". Bare amounts
("debited by 300.0") were still missed, a bank was known only by exact sender headers, and the
category model (ADR 0095) looked at the payee's words alone.

## Decision
1. **The bank can come from the text.** A sender header that is not listed still counts when it holds a
   bank's word and the message names that same bank. `senders.json` holds the names and words.
2. **Parser and corpus grow together.** `parser.js` and `AlertParser.kt` keep the same rules and
   share `capture_corpus.json`. New: bare amounts, remarks, UPI ids with names, and a purpose (ATM
   withdrawal, salary, EMI, interest) as the note when no payee is named.
3. **Category from the whole payment.** Order: the most alike earlier payment to the same payee
   (amount, account, time of day), then the word model, then a naive Bayes over amount, account and
   time for payees never seen, shown only when it is confident.
4. **Notes are learned too.** `suggestedNote` is the name the user gave this payee before, else the
   bank's wording made readable. The stored `counterparty` stays as the bank wrote it.
5. **The notification learns too.** The server answers a new detection with its suggestions, and
   the prompt still showing on the phone puts that category first.
6. **Still no stored weights.** Models are rebuilt from the user's own entries per request (ADR 0103).

## Consequences
- No schema change.
- On the one real history available (143 spends, without amounts or accounts) the new order scores
  about the same as before (121 right of 131 shown, against 120 of 130). The gain from amount and
  account is covered by made-up tests only.
