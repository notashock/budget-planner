# 0095: A category model that learns from each user

Status: proposed (asked for by Ashok, 26 Dec 2026).

## Context

Suggested categories came from a fixed word list and the last answer for the exact same description. That memory was kept on each device, detected SMS used neither, and a new description ("Turf on Sunday" after "Turf booking") got nothing. The web and Android also offered different built-in categories.

## Decision

- One naive Bayes text classifier per user, in `packages/engine/src/categoryModel.js`. A description becomes its words and their 3-letter pieces, and the model counts how often each piece was seen in each category.
- **Nothing trained is stored.** The model is built from the user's own spends when it is needed (about 30 ms for 1,000), so there is no training job and no weights to keep private. A changed category changes the next model.
- `GET /api/v1/categories/entries` lists the user's last 1,000 labelled spends, most recent answer last, and the payees of the bank SMS they logged. The web and Android build the model from that list, so suggestions need no request while typing. Android keeps the list for offline use and removes it on sign-out. The server builds the same model for detected SMS.
- A save teaches the loaded model at once, and so does an edit.
- Order of trust: the last answer for the same description, then the counts. Old entries count half after 120 days. The built-in words are half an entry each, so a user's own habits soon outweigh them.
- **It checks itself.** Before learning an entry with a new description it guesses the category. How sure it must be before it suggests is the lowest level at which at least 65% of this user's recent guesses were right. Below that it says nothing and the form keeps its default.
- Entries under Other, General or Refund teach nothing.
- Built-in categories are now Food, Travel, Shopping, Utilities, Entertainment and Health in both apps. Categories a user made stay as they are.

## Consequences

- The Android copy (`lib/engine/category_model.dart`) must change with the engine's. Both are tested against `packages/engine/test/fixtures/category_model.json`, which holds made-up entries.
- The repository is public: real descriptions must never be used in fixtures or tests.
- The quick category buttons on Android's SMS notification still show the two most used categories, not the model's guess.
