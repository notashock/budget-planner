# 0085: One-tap cancel, and no Fixed/Variable for one-time plans

Status: proposed (asked for by Ashok, 25 Dec 2026).

## Decision

- Every planned row (Transactions > Planned, Plan's timeline) has a ✕ that cancels it at once. There is no question first; the message that follows has **Undo** (`POST /api/v1/transactions/:id/cancel/undo`). This replaces "cannot be undone in v1" in ADR 0064.
- A plan that pays for a goal still asks whether to keep or drop the goal. Undo schedules the goal again, and is refused if the goal was planned again in the meantime.
- The planned salary has no ✕: cancelling it stays in its menu.
- Cancelling one occurrence of a monthly plan leaves the later ones.
- Undo is refused in a closed month, and for a card bill that has been paid.
- Fixed or Variable is asked for monthly plans only. A one-time plan is always stored as Fixed, whatever an older app sends.
- The plan form has no paid toggle. A plan is marked paid from its row or its details, and editing it never changes whether it is paid.

## Consequences

- At rollover an unpaid one-time plan always moves into the new cycle as overdue. Before, one saved as Variable was dropped. One that is no longer wanted is cancelled with one tap.
- One-time plans already saved as Variable follow the same rule; no data is changed.
