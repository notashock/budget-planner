# 0096: Entry form switcher, chips that fill, and lighter scrolling

Status: proposed (asked for by Ashok, 26 Dec 2026). Adds to 0090.

## Decision

- The chosen kind of entry is a wider tab in the accent colour that shows its icon. The mark springs over and stretches on the way, as on Transactions. On Android it can be dragged along the track.
- Every switcher in both apps is this one (`Switcher` in `widgets/switcher.dart` and `components/ui/Switcher.jsx`): Paid / Planned, Details' Day / Month / Year, sign-in, first setup, bank / wallet / card, and the web's terms and privacy pages. It is 40 px tall. The segmented pill and its copies are gone.
- A control that steps through its choices on a tap (`CycleButton`) is a 30 px pill in a full-size touch area.
- The Move form for a person is built like the others: the same amount, the note at the top, "Give back by" as chips (No date, In a week, In a month, or a date), and its save button in the sheet's footer.
- Changing the kind slides the old fields out and the new ones in, from the side of the tapped tab, and the sheet's height follows. The amount does not move, so focus and the keyboard stay. The old fields are a picture on Android (`FormSwitch`) and an inert copy on web (`useFormSwitch`), so no field is ever live twice.
- A form chip fills from where the finger was; the one it replaces fades. All chips do it: `RailChip` on Android, `.entry-choice-pill` on web.
- Haptics: a light tick for choosing a chip or a kind of entry, only when the choice changes. Every switcher ticks too. This is the one addition to 0090's list; menus, cards, dock tabs and loading stay silent.
- Android scrolling:
  - Plan and the entry sheet are painted once and moved, not painted again on each frame (`StillScrollView`).
  - Touches are read at the moment of each frame (resampling), 20 ms back.
  - The app asks for the screen's highest refresh rate at its current resolution.
  - The header and the dock share one blur of the page (`BackdropGroup`).
  - Transactions prepares rows 600 px ahead.
  - The feel of a fling and the stretch at the ends are Android's own, unchanged.

## Consequences

- A higher refresh rate uses more battery while something moves.
- A new long page should use `StillScrollView`, or a list that builds its rows as they come.
