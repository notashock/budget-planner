# 0114: The entry sheet keeps one height, and the amount its focus

Status: proposed (asked for by Ashok, 2 Jan 2027). Changes 0096, where the sheet's height followed the form.

## Decision

- A new entry's sheet is one height for every kind: 760 px at most on Android, 750 px on wide web, and the whole screen but 12 px on a phone's browser. A longer form scrolls inside it; the save button stays at the bottom. Edits and goals, whose kind can't change, stay as tall as their form.
- The amount has the focus when the sheet opens and after every switch, in every form, Move to a person and Invest included. What was typed stays, with the cursor after it.
- The amount stays at the same place in every form. On Android it is the very same field (`EntrySheetParts`), so the keyboard never closes and opens again. On web the focus moves in the same tap, which is what lets a phone show its keyboard.
- Only the fields under the amount move: the old ones fade out in 120 ms, then the new ones slide in, each row setting off 8 px further out than the one above (40 px at most). Nothing but position and opacity changes, and nothing moves when the device asks for less motion.

## Consequences

- A short form (Plan, Transfer) has empty room above the save button.
- A new kind of entry with an amount of its own takes `EntrySheetParts` on Android, and on web keeps the amount as the first child of `.modal-form-scroll-body` with the class `modal-amount-input`.
