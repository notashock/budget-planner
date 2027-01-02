# 0110: Accounts and cards are read by rules first, the model adds to them

## Context
Ashok asked for the SMS and email parsers to tell bank accounts and credit cards apart, without
disturbing the learning models, and said the model "should be an addon to the core principles".
Checking both parsers against the wording HDFC's emails use today, and against common SMS wording,
found alerts read wrongly: a reversal to a card read as a spend, a card bill payment with no card
number dropped, a debit card or a masked UPI id taken for a second account, and the first four
digits of a card taken for its last four.

## Decision
1. **One list of numbers.** Both parsers read every account or card number in the message with its
   kind (account, card, debit card). "From" and "to" decide which one the message is about. A debit
   card is never a second account; neither is a number in the safety footer or a masked UPI id.
2. **Words count when there is no number.** "On your Pixel Play credit card" is a card alert.
3. **Facts before guesses when matching.** A credit card alert only matches a credit card. A debit
   card alert only matches a bank account, whatever the card's digits are. An account known to be at
   another bank is not matched by digits. The bank is read from the account's institution and name.
4. **The model is the add-on.** It is unchanged (ADR 0103). Its own guess is asked for again among
   the accounts that fit when it goes against the message. An answer the user gave before for the
   same digits stands.

## Consequences
- No schema or API change: `instrument` stays `account` or `card`, which the model already knows. The
  server tells a debit card from a credit card by the stored snippet.
- Matching improves for phones with the installed app as soon as the server is live. The SMS reading
  itself needs the next Android release.
- Two credit card numbers on one account (a Visa and a RuPay one) still need one answer from the user.
- Tests use made-up names and numbers; the repository is public.
