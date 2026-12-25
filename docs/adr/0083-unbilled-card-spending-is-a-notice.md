# 0083: Unbilled card spending is a notice, not a reserve

Status: proposed (asked for by Ashok, 25 Dec 2026). Changes point 4 of ADR 0070. ADR 0084 adds the minimum balance as a last way to pay.

## Decision

- What is owed on a card is split in two. The **billed** part (a draft or confirmed bill with money left to pay) is set aside from Safe-to-Spend and shown as "Owed on cards" (`cardReserve`). That includes a confirmed bill's planned payment, which used to count under "Upcoming bills"; it is counted once. The **unbilled** part (`cardUnbilled`) is next month's bill and is set aside from nothing: not Safe-to-Spend, not the minimum balance, held money, upcoming bills or goal savings.
- Plan shows the unbilled amount in its own notice, outside the bar that splits today's balance. The notice says whether today's balance could pay it off now, and the cost:
  - spare = today's balance − upcoming bills − held for others − owed on cards − minimum balance
  - free money is used first, then this month's goal savings. Nothing else is touched.
  - `free`: free money covers it. `savings`: some goal savings must go. `partial`: only some can be paid. `none`: nothing is spare.
- The simulation returns it as `unbilledCards` (`amount`, `status`, `fromFree`, `fromSavings`, `shortfall`, `freeAfter`, `savingsAfter`, `dueDate`, `message`), for the running period only. The engine writes the message so web and Android always say the same.
- Net worth subtracts only billed, unpaid card debt too (asked for by Ashok, 25 Dec 2026). A past month reads it as of that month's last day, so spending that was unbilled then is left out of that month as well.
- In a period that has not started, everything owed is still set aside: that is the period the bill is paid in.

## Example

Balance ₹50,000, upcoming bills ₹15,000, held ₹5,000, minimum ₹10,000, goal savings ₹8,000. Spare is ₹20,000, of which ₹12,000 is free.

- ₹9,000 unbilled: can be paid now, ₹3,000 left to spend.
- ₹16,000 unbilled: can be paid now by giving up ₹4,000 of the ₹8,000 goal savings.
- ₹26,000 unbilled: only ₹20,000 can be paid now, ₹6,000 short.

Safe-to-Spend is worked out from ₹12,000 in all three.

## Consequences

- A swipe no longer lowers Safe-to-Spend on the day. It drops when the bill is generated.
- A swipe lowers net worth when its bill is generated, not on the day. Paying it before that lowers net worth at once.
- Paying unbilled spending early lowers Safe-to-Spend, since that money was not set aside.
