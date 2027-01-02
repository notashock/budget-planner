# Budget Planner

A deterministic monthly budget planner that calculates day-by-day running balances against income, dated expenses, and a safety floor.

## Language

**Plan**:
A dated projection of running balances for a specific month calculated deterministically from income and items.
_Avoid_: Budget sheet, spreadsheet, forecast.

**Safety Floor**:
A minimum cash threshold specified by the user, below which any projected daily balance is flagged as a breach. It is also the month's savings, and grows by whole thousands of what a cycle leaves over when the next salary is logged (ADR 0084). Both apps show it as "Savings", divided between the accounts (ADR 0108) and naming the one thing it is for now (ADR 0115).
_Avoid_: buffer, overdraft limit.

**Timeline**:
A chronological sequence of dated events and running balances resulting from the simulation of a month.
_Avoid_: Ledger, transaction history, statement.

**Event**:
A single dated occurrence (income receipt, recurring item debit, one-time item debit, or fuel log stop) that updates the running balance.
_Avoid_: Transaction, entry, record.

**Salary Credit Date**:
The exact calendar date on which salary is deposited. When credited on or before the 1st of the budget month (such as the 30th of the preceding month), the funds become available cash from Day 1 of the planned month.
_Avoid_: Payday number, salary cycle day.

**Transaction**:
The single canonical entity representing all money-related events across their lifecycle. Stored statuses are `planned`, `successful`, and `cancelled`. Derived states are `due` and `overdue`. Origins are `spot`, `planned`, `goal`, and `transfer`. Only successful transactions count toward spending totals, balances, and category shares.
_Avoid_: Item, planned item, one-time item, recurring item, bill entry, expense record, purchase entry.

**Transfer Transaction**:
A single bidirectional transaction entity representing the actual movement of funds between a source account and a destination account (`origin = transfer`). Transfers are strictly spot transactions created in `status = successful`; they cannot be created as planned commitments. In aggregate unified views it evaluates to a net zero change; when filtered by a specific account, it evaluates dynamically as a withdrawal for the source account or a deposit for the destination account.
_Avoid_: Paired transfer, double-entry transfer, split transfer, transfer legs, planned transfer.

**Person Fund (Held & Lent)**:
A running record of money between the user and one named person. Direction `held` means the person's money is with the user and must be given back; direction `lent` means the user's money is with the person and is owed back. The outstanding amount is derived from its pass-through transactions; the record is `open` until it nets to zero, then `settled`.
_Avoid_: Loan account, IOU, debt item, borrowed income.

**Profile**:
A name and a unique username (`handle`) a user may create. Without one, a user can neither follow nor be found.
_Avoid_: Account (that is a bank account), public page.

**Follow**:
A one-way link from one profile to another that counts once the followed person accepts it. It shows the follower only what is outstanding between the two of them, taken from the Person Funds the followed person marked as being about that follower (ADR 0094).
_Avoid_: Friend, contact, shared budget.

**Pass-Through Transaction**:
A cash movement linked to a Person Fund (`origin` = `held_in`, `held_return`, `lent_out` or `lent_repaid`). It changes account balances but is never income or expense, so it is excluded from spending totals, categories, burn rate and the month-end review.
_Avoid_: Temporary income, refundable expense, fake transfer.

**Held Reserve**:
The money held for other people as of today. It stays in the account balance but is ring-fenced out of Safe-to-Spend, and floor checks use the balance minus the Held Reserve so held cash never hides a breach.
_Avoid_: Escrow, blocked funds, custody balance.

**Credit Card Account**:
An account of type `credit_card` whose balance is negative: what is owed. It is never liquid cash, never the primary or salary account, and has a user-set bill generation day, due day, credit limit and pay-from account.
_Avoid_: Card wallet, negative bank account, loan account.

**Card Swipe**:
Spending on a credit card. It counts as an expense on the swipe day and raises what is owed, but moves no cash until the bill is paid.
_Avoid_: Card expense deferral, pending card debit.

**Card Liability**:
What is owed on all credit cards today, in two parts. The billed part is set aside from Safe-to-Spend, so paying the bill leaves Safe-to-Spend unchanged. The unbilled part is everything no generated bill holds, also after the bill date until the user generates the bill (ADR 0104): it is shown as a notice on Plan and never set aside or taken off net worth (ADR 0083).
_Avoid_: Card balance reserve, credit hold.

**Card Statement (Bill)**:
A bill generated on the card's bill generation day from the card's own entries, as a draft. It takes in new entries until the user generates (confirms) it, correcting it to match the bank if needed; until then an earlier bill stays the one owed. A higher bank amount can be logged as card charges, a lower one as a card credit. Due on the user's due day after the bill date.
_Avoid_: Auto bill, invoice, card EMI.

**Card Bill Payment**:
A transfer from a bank account or wallet into a card. It moves cash once and is never counted as spending.
_Avoid_: Card expense, bill expense.

**Card Payability**:
Whether a card's bills can be paid when due: Covered (free money pays them), Uses savings, or Short. Worked out for each due date from the balance, income, expenses, everyday pace, other cards and savings (ADR 0109); after this cycle, income and spending are what past cycles had by the same day (ADR 0112). The 0-100 score behind it is not a bureau credit score and is not shown.
_Avoid_: Credit score, CIBIL score, credit rating.

**Spot Transaction**:
A transaction logged on the spot that bypasses planning and is created directly in `successful` status (`origin = spot`).
_Avoid_: Quick expense, ad-hoc item, out-of-pocket item.

**Planned Transaction**:
A scheduled future commitment created in `planned` status (`origin = planned`) with a planned amount and planned date. If no date is provided, it is automatically assigned to the algorithm-recommended date.
_Avoid_: Planned item, scheduled item, upcoming bill.

**Goal**:
A separate target purchase entity. It is created `logged` and can be `scheduled`, `achieved`, or `dropped` (ADR 0064); deferral and reactivation add `deferred` and `active` (see **Goal Lifecycle Status**). When scheduled, it creates a 1-to-1 linked planned transaction (`origin = goal`).
_Avoid_: Purchase goal item, wishlist item, target item.

**Balance Sheet**:
What the user owns less what they owe today, on the Wealth tab (ADR 0098). Owned: money in accounts, investments, other assets and money lent. Money in accounts is split into **savings** (Plan's minimum balance plus goal savings) and what is left for bills and spending. Owed: loans, billed card dues, overdrawn accounts and money held for people. Its result is **net worth**.
_Avoid_: Calling the Accounts total net worth; that one is **net cash** (accounts less billed card dues).

**Holding**:
An investment, asset or loan on the Wealth tab, at the value the user last typed and what went in or came out since. Adding one that is already owned moves no money.
_Avoid_: Account, portfolio.

**Holding move**:
Money put into an investment or asset, taken out by selling it, or paid by it (ADR 0101). Each move is one or two ordinary entries linked to the holding. A sale returns the cost of what was sold; anything above that is a **gain**, which is income.
_Avoid_: Refund, for money that came back from a sale.

**Needs, Wants and Saved**:
How a month's income was used, on the Wealth tab (ADR 0098). Every settled entry that is spending is a **need** (a bill, an essential category or groceries) or a **want** (eating out included); **saved** is income less both, and what was invested is part of it. One month is shown: the running one once its income is in, else the last whole one. The **usual month**, which next steps are worked out from, is the median of the last six whole months.
_Avoid_: Saved on the Details card, which is the change in net cash since the last closing.

**Emergency Fund**:
Money to live on when income stops, always shown on the Wealth tab (ADR 0098). Its total is recent monthly spending times the months to keep, so it follows income and spending. What it has is the user's own money in accounts that is not promised elsewhere.
_Avoid_: Minimum balance (Plan's floor for a month), held reserve (other people's money).

**Next Steps (Money Plan)**:
The ordered suggestions for where money should go, worked out by fixed rules from the user's own whole months of income and spending (ADR 0098). Suggest only: nothing is moved.
_Avoid_: Model, financial advice.

**Goal Transaction**:
A planned transaction generated by scheduling a Goal (`origin = goal`, linked via `goalId`). When marked successful, the linked goal transitions to `achieved`. If cancelled, the user selects whether the goal returns to `logged` or is `dropped`.
_Avoid_: Goal item, goal expense.

**Due Transaction**:
A derived state for a planned transaction whose scheduled date falls on today or within the due window (default 3 days). Used for badges, sorting, and reminders; never stored in the database.
_Avoid_: Due item, imminent bill.

**Overdue Transaction**:
A derived state for a planned transaction whose scheduled date has passed without payment settlement. Used for badges and alerts; never stored in the database.
_Avoid_: Overdue item, late bill, expired item.

**Transaction Settlement (Mark as Paid)**:
The transition of a planned transaction from `planned` to `successful`, recording actual amount and actual date while preserving planned values. Moves the record out of the Planned view into actual transactions.
_Avoid_: Item payment, settling planned item, copying item to transaction.

**Transaction Cancellation**:
The transition of a planned transaction from `planned` to `cancelled`. Dead plans are excluded from the Planned view. One tap on a planned row cancels it, and the message that follows has Undo, which makes it a plan again (ADR 0085). For a monthly plan it calls off that occurrence only.
_Avoid_: Item deletion, dropping item.

**Credit / Refund Mapping**:
The targeted association of an incoming credit or refund transaction strictly and exclusively to an existing spent transaction (`refund_target_transaction_id`).
_Avoid_: Linking refunds to planned transactions, bill reversal.

**Unplanned Allowance**:
The remaining liquid cash cushion after accounting for the safety floor and active commitments, dynamically derived from the Pace-Adaptive Safe Velocity calculation.
_Avoid_: Buffer, slush fund, petty cash, static allowance quota.

**Safe to Spend per Day**:
The remaining unplanned allowance (Safe Velocity daily rate) calculated as dynamic free surplus divided by the remaining calendar days in the month.
_Avoid_: Daily budget, rigid daily burn quota.

**Goal Lifecycle Status**:
The state of a purchase goal within a budget month. Open goals get a safe purchase-date recommendation, evaluated against cash flows in strict priority order: `logged` (the state a new goal is created in, and the state a cancelled goal transaction can return it to) and `active` (set when a deferred goal is reactivated). `scheduled` means it has been turned into a linked planned transaction. `deferred` means it was pushed to the following budget month, by hand or by auto-deferral; it is not evaluated until reactivated. `achieved` and `dropped` are closed. Legacy rows may still say `evaluating` (treated as `active`) or `ready` (treated as `scheduled`).
_Avoid_: Evaluating, pending, queued, purchased.

**Priority Tier**:
A 3-tier visual ordering system for same-day items: High (3 bars / 0), Medium (2 bars / 1), and Low (1 bar / 2), controlling the deterministic order in which simultaneous expenses draw on the daily balance.
_Avoid_: Priority number, rank, star rating.

**Goal Safety Buffer**:
The minimum cash surplus from candidate purchase date to month-end calculated strictly from the Plan screen's baseline running-balance timeline: $\min_{t \ge d} (\text{running balance}_t) - \text{price} - \text{safetyFloor}$. If negative, the purchase is deemed infeasible and deferral to next month is recommended.
_Avoid_: Static buffer, opening balance margin.

**Dynamic Goal Auto-Deferral**:
An automated lifecycle transition that shifts an active purchase goal to deferred status when new actual expenses reduce the projected safety buffer below zero, safeguarding the safety floor.
_Avoid_: Goal cancellation, manual deferral requirement.

**Goal-Deferred Auto-Created Month**:
A budget month provisioned automatically by the system when a purchase goal is deferred into the next calendar month and that month does not yet exist. It is initialized with zero opening balance, zero income (`incomeAmount: 0`), no salary deposit account (`salaryBankAccountId: null`), uncredited salary (`isSalaryCredited: false`, `salaryCreditedDate: null`), and inherits the previous month's safety floor to maintain baseline safety protection until salary is explicitly logged.
_Avoid_: Prefilled salary month, synthetic payday clone.

**Unified Entry Modal**:
A single consolidated dialog with a top segmented switch to record actual spending transactions or schedule planned budget items from a single entry point.
_Avoid_: Separate logging modals, disjointed item forms.

**Safe Velocity (Pace-Adaptive Allowance)**:
A dynamically calculated discretionary spending capacity derived from current liquid cash, active purchase goals, and real spending pace, with all unpaid planned budget items excluded from deductions until marked paid. It recalculates the sustainable daily spend to guarantee reaching month-end with a preserved safety floor cushion.
_Avoid_: Static allowance, rigid spending limit, arbitrary daily quota.

**Mobile Glance-and-Act Hierarchy**:
A mobile-optimized screen layout ordering that surfaces critical status and instant execution before detailed analytics: Floor Status & Safe Velocity Card -> '+ New Entry' Action Bar -> Curved Timeline Chart -> Detailed KPI Cards -> Interactive Timeline List.
_Avoid_: Desktop-mirror layout, buried action buttons, chart-first overflow.

**Mobile Density Tier**:
A calibrated visual compacting scale triggered strictly on viewports under 640px that tightens screen margins, card insets, grid gaps, typography scale, and button/input dimensions to provide an ergonomic native-app feel while leaving the desktop layout and tablet spacing completely untouched.
_Avoid_: Global CSS font reduction, fixed-zoom breakpoint, responsive layout breakage.

**Header Salary Floor Indicator**:
A persistent, compact status pill residing in the top application header beside the month selector that communicates instantaneous safety floor integrity (safe cushion or active breach deficit), replacing the vertical floor banner on the dashboard page body.
_Avoid_: Dashboard floor card, full-width alert banner.

**Timeline Middle-Date Spine**:
A 3-column interactive event row architecture placing the time anchor (`Day X`, `Today`, formatted date) in the central column as a vertical axis separating qualitative item metadata (left) from financial delta and balance figures (right).
_Avoid_: Far-left date column, disconnected date badges.

**Cumulative Expenses Trajectory**:
A secondary dotted outflow curve rendered synchronously alongside the running balance spline on the timeline chart, illustrating month-to-date expenditure accumulation against remaining liquidity.
_Avoid_: Collision with main balance line, unscaled dual axes.

**Items Bento Grid**:
A responsive multi-column grid layout for budget items that organizes item metadata, priority tiers, prominent amounts, and management actions into structured bento tiles.
_Avoid_: Single-column list on wide screens, cramped action buttons.

**Ambient Outflow Spline**:
A subtle, low-opacity (0.45) curved spline representing cumulative expense trajectory overlaid onto the daily balance chart, providing a non-intrusive macro view of spending acceleration without competing with the primary balance curve.
_Avoid_: Harsh rigid steps, high-contrast colliding lines.

**Monochrome Form Dropdowns**:
A unified select and floating popover menu system styled with custom SVG glyphs, contextual border focus states, and elevated blur surfaces matching the monochrome design system.
_Avoid_: Default browser-rendered selects with OS-native chrome.

**Searchable Match Popover**:
A floating interactive item picker in the transaction logger featuring quick filter search, a clean continuous list with compact inline tags (`recurring`, `fixed`) without cumbersome group headers, and direct unexpected spending drawdown selection.
_Avoid_: Dense unsearchable native select tags or cluttered category section headers.

### Category Model
What suggests a category for a description, learned only from the same user's own labelled spends (ADR 0095). A correction teaches it. It suggests nothing when it is not sure enough for that user.
_Avoid_: A model shared between users, or stored weights.

**Holistic Month Review**:
An end-of-month audit popup integrating the **Dynamic Survival Cushion** (free surplus remaining and safe velocity burn pace), fixed and recurring commitments (rent, EMIs, recurring subscriptions), categorized spending breakdown, and projected next-month survival cushion recommendations.
_Avoid_: Static allowance-only review that ignores recurring overhead or dynamic liquidity.

**Purchase Goals Bento Grid**:
A responsive multi-column card layout on the goals screen organizing purchase goals into structured cards with prominent target prices, monochrome status badges, compact recommendation insight boxes, and streamlined action triggers.
_Avoid_: Full-width vertical stacked lists with heavy colored banners.

**Pending Planned Item**:
A scheduled expense whose scheduled date has arrived or passed but whose payment has not yet been disbursed (`isPaid: false`). The funds remain credited in the current bank balance while the projected debit is pushed forward to today/future, preventing premature cash depression while still safeguarding month-end reserves.
_Avoid_: Floating debt, unpaid invoice, phantom debit.

**Affordable Goal Bundle**:
A mathematically evaluated combination of active purchase goals whose collective purchase price fits safely within the current dynamic survival cushion without risking a safety floor breach before month-end.
_Avoid_: Wishlist cart, multi-buy package, goal group.

**Pace-Calibrated Payment Date Recommender**:
An algorithm that determines the earliest viable calendar date to schedule an expense by factoring in available liquid cash, the user's empirical spending velocity (daily burn rate), upcoming committed fixed bills, and the safety floor cushion, rather than deferring arbitrarily to month-end.
_Avoid_: End-of-month deferred date picker, static day scheduler.

**Month-Scoped Payment Status**:
The tracking of payment disbursement (`isPaid: true/false`) isolated strictly to a specific budget month, ensuring recurring monthly expenses automatically reset to pending upon the start of each month until explicitly confirmed.
_Avoid_: Global recurring paid flag, permanent payment toggle.

**Swiss-Linear Monochrome Aesthetic**:
The visual design architecture of the application, defined by deep obsidian `#09090b` and pure white `#ffffff`, hairline 1px zinc borders (`#27272a` / `#e4e4e7`), Geist/Inter typography with tabular figures (`tnum`), and strictly zero chromatic saturation.
_Avoid_: Rainbow UI, pastel tags, saturation accents, muddy gray-on-gray borders.

**Adaptive Navigation Architecture**:
A responsive navigation layout featuring an integrated segmented pill navigation bar in the top header for desktop and tablet viewports, transitioning to a compact, thumb-accessible bottom tab bar on mobile viewports (<640px) while reclaiming desktop viewport height.
_Avoid_: Pinned bottom bar on wide desktop, desktop hamburger menu, fixed mobile-first layout.

**High-Contrast Monochrome Breach Inversion**:
A visual status paradigm for critical financial safety alerts (floor breaches and deficit warnings) utilizing solid inverted pills (pure white background on dark mode, pure black on light mode) with crisp geometric glyphs (▲ / ✓) and hairline contrasting borders, ensuring instantaneous visual hierarchy without relying on color cues.
_Avoid_: Red text on dark gray, subtle warning borders, color-only indicators, indistinguishable gray alert pills.

**Choreographed Modal Lifecycle**:
A coordinated entry and exit orchestration using GSAP and React state that defers unmounting until dismissal tweens complete, guaranteeing fluid backdrop dissolves and surface transitions without sudden DOM popping.
_Avoid_: Abrupt conditional unmounting, cut-off exit transitions, unmanaged modal unmounts.

**Swiss-Precision Motion Profile**:
A non-elastic, high-velocity easing standard (`power3.out` entry at ~280ms, `power2.in` exit at ~180ms) tailored for the Swiss-Linear monochrome aesthetic, prohibiting bounce, overshoot, and chromatic flourishes while delivering instantaneous tactile response.
_Avoid_: Bouncy elastic springs, slow floaty easings, linear transitions.

**Sliding Segmented Mode Track**:
A GSAP-driven sliding pill indicator that smoothly interpolates position and width across segmented view switchers (such as Log Spending vs Plan Budget Item) while triggering staggered, micro-delayed form field entries.
_Avoid_: Abrupt view cutovers, jumpy tab highlights, uncoordinated multi-mode swaps.

**Bottom-to-Top Mobile Slider (Unified Drawer)**:
A mobile bottom sheet architecture replacing static modal dialogs on viewports under 640px, featuring slide-up entrance, 1:1 real-time drag-to-dismiss gesture tracking, body scroll lock, and content-adaptive dynamic viewport capping (`100dvh`).
_Avoid_: Dual scrolling container, inner scrolling with fixed outer box, disconnected desktop-on-mobile dialog.

**Gesture Drag-to-Dismiss Threshold**:
A calibrated touch interaction model where downward drag past 80px or rapid velocity dismisses the mobile slider with proportional backdrop dimming, while drags below threshold snap cleanly back to `y: 0` via a spring interpolation.
_Avoid_: Hard dismissal without threshold, rigid non-draggable sheets, flick-only gesture detection.

**Two-Stage Scroll-Expanded Drawer**:
A mobile drawer state architecture where scroll engagement (`scrollTop > 0`) or input focusing elevates the bottom sheet from its resting content-adaptive height (~70vh) to a near-full-screen expanded viewport (`calc(100dvh - 12px)`), providing a 2-stage downward gesture collapse (Expanded ➔ Resting ➔ Dismiss).
_Avoid_: Fixed static height sheet, input squishing, sudden non-interpolated height snap.

**Monochrome Calendar Popover**:
A custom date picker architecture featuring a floating obsidian/zinc month calendar grid, keyboard navigation, and pre-month negative day support, replacing disparate browser-native date inputs.
_Avoid_: Browser-native OS date picker, disparate calendar chrome, text-only date strings.

**Sparkle Safe-Date Link**:
An understated inline action trigger with a geometric sparkle glyph for initiating pace-calibrated purchase date estimations without visual clutter.
_Avoid_: Clunky boxed action buttons in field labels, hidden date calculators.

**Tiered Activity & Skeleton Loaders**:
A unified application-wide loading paradigm comprising an initial brand splash loader, a header activity progress line, and pulsing zinc skeleton cards.
_Avoid_: Unstyled plain text loading strings, jarring full-screen modal spinners on minor API requests.

**Dynamic Adaptive Popovers**:
Popovers and dropdown pickers (including the monochrome DatePicker calendar and planned item mapper) dynamically evaluate available vertical space above and below the trigger relative to the viewport and scroll parent. If the space above is clearly visible and unobstructed, the popover pops upward (`bottom: calc(100% + 6px); top: auto;`); if space below is clear and unobstructed, it pops downward (`top: calc(100% + 6px); bottom: auto;`) with an elevated solid opaque background (`var(--bg)` with 1px zinc hairline border and deep shadow), preventing overflow clipping in modals or viewports.
_Avoid_: Hardcoded single-direction popovers cutting off outside viewports, semi-transparent dropdown backgrounds.

**Dynamic Viewport Modal Containment**:
Strict capping of mobile review sheets to `calc(100dvh - 24px)` with bounded gesture translation clamped to `y >= 0` via `gsap.utils.clamp`, smooth internal touch scrolling, and safe area inset padding, preventing modals from expanding or sliding beyond the top or bottom of the mobile viewport.
_Avoid_: Unbounded touch translations, modals cutting off behind browser toolbars, uncapped vertical sheet heights.

**Hardware-Accelerated Animation Pipeline**:
An animation and computation pipeline optimized for 60fps interaction: memoizing expensive cubic Bézier SVG path calculations (`StepLineChart`), batching layout reads and writes before GSAP tweens, and cleaning up active tweens on unmount.
_Avoid_: Per-hover SVG path recomputations, unmanaged orphan tweens, layout thrashing in animation loops.

**Component Error Boundary**:
A fault-isolation layer wrapping critical dashboard views and SVG charts (`StepLineChart`, `PlanScreen`, and main screen tab router) that catches runtime exceptions, isolates failures from unmounting parent trees, and renders an elegant Swiss-Linear recovery interface ("Try again" / "Reload").
_Avoid_: Uncaught React runtime crashes, unhandled white screens, silent component unmounting.

**Web Component Verification Pipeline**:
An automated component test suite in `@budget/web` powered by Vitest, JSDOM, and `@testing-library/react` integrated directly into the root `npm run test:all` script and GitHub Actions CI workflow (`ci.yml`), validating interactive contracts (touch gestures, upward popovers, month-year navigation, and error isolation) across all core components before build and deployment.
_Avoid_: Untested client-side UI components, manual regression testing of chart gestures and popovers.

**Bank Account**:
An institutional financial depository (e.g. checking, savings, salary) with an institution name, account number/identifier, opening balance, and dedicated ledger tracking.
_Avoid_: Unified account, fund source, generic account.

**Wallet**:
A distinct liquid cash or digital balance store (e.g. physical cash envelope, mobile wallet) managed separately from institutional bank accounts with its own opening balance and transaction history.
_Avoid_: Petty cash, pocket money, sub-account.

**Account Attribution**:
The explicit assignment of a planned budget item, transaction, or income receipt to a designated Bank Account or Wallet, tracking balance deltas per source while preserving aggregate monthly projection.
_Avoid_: Account tagging, fund earmarking.

**Unified Aggregate Simulation**:
A deterministic projection calculating the overall liquid cash timeline and safety floor across all accounts, while simultaneously generating per-account running balance breakdowns.
_Avoid_: Global simulation, multi-account merge.

**Paired Account Transfer**:
A zero-sum movement of funds between a source Bank Account or Wallet and a destination Bank Account or Wallet, adjusting individual balances without altering the aggregate liquid cash timeline.
_Avoid_: Internal transfer, account swap, balance move.

**Per-Account Opening Balance**:
The recorded opening cash position of a specific Bank Account or Wallet at Day 1 of a budget month, carried over from the prior month's ending balance during rollover or initialized during month setup.
_Avoid_: Account baseline, account seed balance.

**Primary Account**:
A designated primary Bank Account or Wallet configured as the default payment source in entry forms to streamline logging, while allowing instant switching or unassigned fallbacks.
_Avoid_: Master account, main account.

**Unassigned Balance Pool**:
Funds, items, or transactions not tied to any specific Bank Account or Wallet, participating solely in aggregate monthly simulation calculations without affecting individual account ledgers.
_Avoid_: Floating pool, orphaned transactions.

**Accounts Screen**:
A primary application view featuring a segmented switch between Bank Accounts and Wallets, presenting status cards, live balance breakdowns, inter-account transfer triggers, and individual account activity ledgers.
_Avoid_: Banking tab, wallets page, financial accounts list.

**Salary Deposit Account**:
The designated Bank Account into which the monthly primary salary is deposited on the salary credit date, automatically updating that account's projected and actual balance.
_Avoid_: Payroll account, salary destination.

**Account Minimum Balance**:
An optional user-defined threshold on an individual Bank Account that triggers an inline low-balance alert if projected or actual balance dips below it, operating independently of the aggregate monthly safety floor.
_Avoid_: Minimum safety floor, account buffer.

**Base Currency Unification**:
The enforcement of a single unified currency across all Bank Accounts, Wallets, and cash flows within a budget month, preserving deterministic integer minor-unit math without foreign exchange complexity.
_Avoid_: Multi-currency conversion, FX rate calculation.

**Tri-Mode Unified Entry Modal**:
A three-segment modal architecture ([ Log Spending | Plan Item | Transfer ]) allowing rapid capture of actual expenditures, budget planning, or zero-sum inter-account fund movements within a single choreographed dialog.
_Avoid_: Separate transfer dialog, dual-tab-only modal.

**Account Timeline Filter**:
A horizontal pill selector on the Plan screen enabling instant toggling between aggregate monthly liquidity and account-specific running balance trajectories and event histories.
_Avoid_: Account chart switch, bank view selector.

**Goal Funding Source**:
An optional designated Bank Account or Wallet assigned to a Purchase Goal, requiring the Goal Date Estimation Pipeline to verify both overall liquidity safety and source-specific balance viability before recommending a purchase date.
_Avoid_: Target account, savings fund.

**Account Archival**:
A non-destructive deactivation of a Bank Account or Wallet that hides it from active entry selectors while preserving all historical transactions, past month opening balances, and simulation integrity.
_Avoid_: Hard deletion, purge, account drop.

**Composite Opening Balance Input**:
A dynamic form interface in Month creation and settings dialogues that accepts opening balances per active Bank Account and Wallet, automatically computing and updating the aggregate month opening balance.
_Avoid_: Manual sum entry, lump sum opening input.

**Auto-Provisioned Primary Bank Account Migration**:
An automatic, idempotent data initialization process that generates a default Primary Bank Account for existing users with unassigned legacy records, backfilling unassigned Months, Items, Transactions, and Goals so that dashboard balances and running curves transition seamlessly without discontinuity.
_Avoid_: Manual account seeding, destructive backfill, unmigrated data wipe.

**Legacy Migration Consent Modal**:
A first-load prompt presented to users with existing budget records but no configured bank accounts, requesting explicit consent and details (account name, institution, minimum balance) to transition unassigned opening balances, historical transactions, and incoming salary credits into their new primary account.
_Avoid_: Silent auto-migration, forced unconsented account creation.

**Salary Depository Routing**:
The explicit assignment of a designated Bank Account to receive the primary monthly salary inflow on the salary credit date, managed directly within the Month Baseline Configuration on the Accounts screen and inherited across month rollovers.
_Avoid_: Static payroll destination, hardcoded salary account.

**Unified Migration Gate**:
A consolidated interaction pattern where initiating account creation from any UI entry point (the migration modal, the Accounts screen banner, or the '+ Add Bank' button) routes unmigrated users into the canonical migration authorization flow, preventing fragmented unassigned states.
_Avoid_: Disconnected account forms, split creation pathways.

**In-Form Salary Depository Linking Consent**:
A contextual consent control integrated directly inside the Add/Edit Bank modal that enables designating a newly configured bank account as the active salary depository if and only if no salary deposit bank is currently linked, directly synchronizing the active month settings and user defaults upon creation.
_Avoid_: Requiring navigation to Month Settings to establish initial salary bank routing, allowing duplicate salary depositories.

**Transaction Account Attribution**:
The explicit assignment of an actual spending debit or refund credit to a specific Bank Account or Wallet within the Unified Entry Modal, ensuring transaction liquidity impacts and running balances are attributed to the designated account in timeline simulation and ledger records.
_Avoid_: Unattributed transaction, split-ledger logging, phantom expense.

**Mandatory Account Linking**:
The strict requirement that every planned budget item and logged transaction must be bound to an active registered Bank Account or Wallet upon creation or editing, eliminating unassigned or orphan cash entries.
_Avoid_: Optional account binding, unlinked budget items, floating expenses.

**Immediate Paid Item Debit**:
The simulation rule whereby any planned budget item flagged as paid (`isPaid: true`) is treated as having executed cash withdrawal on or prior to the current day, immediately reducing the designated bank account's current balance (`todayBalance`) and the aggregate today's balance regardless of its original scheduled calendar date.
_Avoid_: Delayed paid realization, future-dated paid deduction.

**Synchronized Matched Transaction Attribution**:
The automatic synchronization mechanism that updates the payment account of a logged actual transaction whenever its linked planned budget item is reassigned to a different Bank Account or Wallet, ensuring planned allocations and actual deductions remain in lockstep.
_Avoid_: Mismatched payment accounts, divergent planned-actual attribution.

**Account-Driven Balance Truth**:
The core architectural invariant stating that Bank Accounts and Wallets are the sole source of truth for all monetary balances in the system. An aggregate month opening balance is strictly the sum of its individual account opening balances, and unassigned balance pools are completely prohibited.
_Avoid_: Disconnected month opening balance, floating ledger, independent pool.

**Unified Account-Linked Month Provisioning**:
The onboarding and month initialization interaction whereby fresh users with zero registered accounts configure their primary bank account directly within the month creation dialog, atomically creating both their primary bank ledger and initial budget month.
_Avoid_: Accountless month setup, deferred banking onboarding.

**Mandatory Goal Funding Earmark**:
The strict requirement that every purchase goal must designate a funding Bank Account or Wallet, ensuring goal feasibility and 1-tap conversion are directly verified against real account reserves.
_Avoid_: Unfunded goal, abstract savings target.

**Full Calculated State Ingestion**:
An automated data transfer mechanism that absorbs 100% of an existing active budget month's calculated figures (opening and current liquid balance, salary credit, committed planned expenses, and actual transactions) into the user's primary bank account in a single atomic transaction, preserving all historical dashboard figures without calculation loss or manual re-entry.
_Avoid_: Fractional balance migration, manual ledger re-entry, data purge during account setup.

**Unified Balance Aggregation**:
The dashboard presentation mode in which every top-line financial indicator (Monthly Income, Total Expenses, Today's Balance, Month-End Balance, and Dynamic Safe Velocity) reflects the exact mathematical summation across all registered active bank accounts and wallets.
_Avoid_: Synthetic overall balance, approximate portfolio estimate.

**Account-Isolated Trajectory**:
The filtered dashboard mode activated by selecting a specific bank account or wallet, where the Dynamic Safe Velocity card, KPI summary grid, step-line balance curve, and interactive timeline reflect only the cash flows, reserves, minimum balance constraints, and committed bills of the selected account.
_Avoid_: Global metrics on isolated timeline, cross-account bleed in single-account view.

**Internal Transfer Neutrality**:
The presentation rule establishing that internal transfers between a user's own accounts have net-zero impact ($₹0$) on the unified running balance timeline, while reflecting discrete debit and credit events when viewing the source and destination account trajectories respectively.
_Avoid_: Inflated total expenses from transfers, double-counted income from internal moves.

**Prominent Data Transfer Banner**:
A high-visibility contextual call-to-action rendered on the Plan screen for users with existing calculated data but no bank accounts, providing immediate 1-tap migration into their primary bank account.
_Avoid_: Hidden migration links, buried settings actions.

**Single Unified Migration Flow**:
The consolidated, solitary migration experience triggered exclusively from the Plan screen's transfer banner. It presents an all-in-one setup modal that collects primary bank details (when 0 accounts exist) and transfers opening balance, salary depository, unlinked planned items, and transactions in a single atomic transaction.
_Avoid_: Fragmented migration checkboxes across multiple modals, secondary migration wizards.

**Header Salary & Safeline Linking**:
A compact button beside the month selector in the application header opening a focused 3-field modal (Salary Credited Bank Account, Monthly Salary Amount, and Overall Safeline Floor) to dynamically adjust monthly income flow and liquidity baseline without requiring a separate settings page.
_Avoid_: Standalone month settings card, disconnected salary routing.

**Global Month Safeline**:
The overarching safety floor for the entire budget month that applies universally across all bank accounts and wallets, guaranteeing that the aggregate liquidity curve never falls below the user's emergency cash buffer.
_Avoid_: Fragmented per-account safety floors, conflicting individual safelines.

**Multi-Stream Income Logging**:
The ability to record both scheduled monthly salary and ad-hoc income inflows (e.g. freelance earnings, bonuses, investment dividends) directly attributed to designated bank accounts or wallets in the Unified Entry Modal.
_Avoid_: Static single-salary limitation, untracked cash receipts.

**Account-Attributed Net Liquidity**:
The continuous tracking and aggregation of cash positions where an individual account's Today's Balance and Lowest Balance strictly evaluate its opening balance, all attributed income credits, tagged expense debits, and net inter-account transfers, rolling up into the exact mathematical sum on the unified dashboard.
_Avoid_: Disconnected account ledgers, untracked transfer imbalances.

**Legacy Transaction Auto-Attribution & Lowest Balance Precision**:
The automatic fallback routing of any existing or newly imported transactions and planned items without an explicit account or marked as unassigned to the user's primary bank account (while strictly safeguarding valid wallet assignments). Both the isolated primary bank account view and the unified aggregate view continuously reflect today's balance (credited income + opening balance - debited transactions to date) and dynamically pinpoint the lowest balance and date across the entire monthly trajectory.
_Avoid_: Lost unassigned transactions disappearing from bank balance curves, lowest balance defaulting to opening balance after initial salary credit, over-writing non-bank wallet transactions.

**Salary Credited Action Isolation**:
The strict restriction of the salary credit status badge (`✓ Credited` / `⚡ Mark Credited`) and the credit date modification trigger (and popover calendar) exclusively to the designated salary bank account view. When viewing All Accounts (Unified) or other bank accounts and wallets, all salary-specific modification controls are hidden to maintain domain clarity.
_Avoid_: Salary editing controls appearing on non-salary accounts or in the unified all-accounts overview.

**Past-Zero Resilient Lowest Balance**:
The liquidity evaluation rule specifying that if an account's balance touched zero or lower in the past (prior to `currentDay`, e.g. before initial monthly salary deposit or opening balance ingestion), the engine ignores those historical zero points and evaluates the account's lowest balance and lowest date strictly across current and future points (`day >= currentDay`).
_Avoid_: Artificial 0 lowest balance alerts locking an account's liquidity metric to a pre-funding past state.

**Universal & Isolated Burn Pace Architecture**:
Burn pace (spending rate per elapsed day) calculated symmetrically at both aggregate and per-account scopes based on all real expense transactions logged to date. Unified view evaluates all transactions across all accounts and wallets, while isolated bank/wallet views evaluate transactions specifically attributed to that financial vessel.
_Avoid_: Restricting burn pace solely to unplanned transactions or omitting burn pace from isolated account views.

**Single-Spline Liquidity Timeline**:
The streamlined SVG curve presentation focusing entirely on the daily running cash balance trajectory against the safety floor, omitting auxiliary cumulative expense curves to prevent visual clutter and maintain full dynamic vertical scaling.
_Avoid_: Cluttering the timeline with secondary cumulative expense curves or inflating chart bounds with total expense values.

**Isolated Account Trajectory & Lowest Point Evaluation**:
The strict evaluation of per-account daily trajectories where an individual bank account or wallet computes its lowest point exclusively from its own attributed events. If an account touched 0 in the past prior to today, the system ignores those past zero-dips and evaluates the lowest point across the future horizon (`day >= currentDay`); otherwise, it reflects the true lowest dip across the entire month.
_Avoid_: Inaccurately falling back to the global all-accounts trajectory for individual bank views or allowing pre-funding past 0-dips to distort current safety margins.

**Zero-Transaction Account Liquidity Preservation**:
An account with zero logged transactions maintains a flat daily balance curve equal to its opening balance across all days of the month, resulting in identical opening, today, ending, and lowest balances without inheriting aggregate activity from other accounts.
_Avoid_: Empty curves defaulting to unified aggregate curves and falsely displaying other accounts' spending or lowest points.

**Layered Elevation & Anti-Clipping Popover Stacking Context**:
An elevated stacking architecture where active date pickers and popovers dynamically elevate their container (`.datepicker-container.open`) and parent `.form-group` with `z-index: 1000; isolation: isolate;` and `has-open-datepicker`, guaranteeing the floating calendar or dropdown renders strictly above all subsequent form inputs, buttons, and siblings regardless of DOM order or vertical collision direction.
_Avoid_: Datepickers or popovers rendering underneath subsequent form fields, inputs clipping popovers due to standard document flow.

**Universal Account Minimum Balance Architecture**:
Both institutional Bank Accounts and Wallets support an optional `minimumBalance` threshold with robust currency parsing (sanitizing currency glyphs, commas, and formatted strings to integer minor units) and explicit ObjectId validation on API endpoints, preventing 500 server crashes and properly contributing to the aggregated monthly safety floor.
_Avoid_: Missing wallet minimum balance fields, unvalidated ObjectId casting in PUT/POST routes, unhandled NaN currency values.

**Isolated Consumption Burn Pace & Self-Transfer Exclusion**:
Burn pace (spending rate per elapsed day) strictly isolates expenses to their declared account type and account/wallet identifier, omitting formal transfers (which represent internal movements rather than net outflows) so liquidity consumption reflects true external expenditure.
_Avoid_: Counting internal transfers as consumption, mixing wallet expenses into bank burn rates, unassigned transactions leaking into non-primary accounts.

**Unified Metric Summation Contract**:
In the All Accounts view, the headline Burn Pace, Dynamic Safe Velocity, and Committed Bills metrics represent the exact mathematical sum of the respective metrics across all registered bank accounts and wallets, deriving the unified pace status badge (stable/contracting/expanding/critical) directly from the aggregate pace comparison.
_Avoid_: Calculating unified safe velocity on decoupled global surplus when individual accounts have differing surplus pools, disparate committed bills sums.

**Unified Lowest Balance Summation**:
In the All Accounts view, the headline `lowestBalance` represents the exact mathematical sum of the lowest balances computed across all individual bank accounts and wallets (`\sum account.lowestBalance`), while `lowestDate` reflects the calendar date on the aggregate liquidity timeline when total liquid cash reaches its lowest point.
_Avoid_: Showing an isolated aggregate single-pool lowest dip in All Accounts when individual account safety margins are computed per bank/wallet.

**GSAP React Micro-Interactions & Animated Modals**:
All secondary screens and modal dialogs (`AccountsScreen`, `SalarySafelineModal` "Log Salary", `TransferCalculationsModal` "Data Transfer", and inline account creation modals) standardize on `@gsap/react` via `AnimatedModal` and scoped refs. They feature hardware-accelerated entrance (`power3.out`), smooth exit timelines (`power2.in`), sliding segmented tab indicators, and staggered card list reveals matching the high-polish aesthetic of `UnifiedEntryModal`.
_Avoid_: Abrupt modal unmounting without exit transitions, un-scoped GSAP queries, jarring instant tab switches without sliding indicators.

**Expected Salary 10-Day Window & Logging Lock Architecture**:
Salary details and date logging (`Log Salary`) are strictly governed by an expected salary credit window calculated deterministically by `@budget/engine`'s `getSalaryWindowStatus(month, currentDate)`. The expected credit day defaults to `month.incomeCreditDay` (or Day 1 if unconfigured). The logging window opens exactly 5 days before the expected credit date and remains open for 10 consecutive days through 4 days after the expected date (e.g. for Day 1 salary, opens on Day -5 / preceding month-end and closes after Day 4). Outside this 10-day period:
1. The "Log Salary" header button beside the month dropdown is disabled, rendering a lock icon (`🔒 Log Salary`) with a descriptive tooltip indicating the exact unlock date (`Unlocks on [Date] — 5 days before expected salary credit`) or closure status (`Window closed on [Date]`).
2. Inside `SalarySafelineModal`, a prominent lock banner informs the user of the locked status, and form submission is disabled to prevent out-of-window mutations.
3. Unconfigured Month Exemption: If a month has no configured salary details yet (`!incomeAmount && !salaryBankAccountId`), the window lock is suspended (`isUnconfigured: true`, `isLocked: false`) allowing initial setup anytime; once configured, the 10-day window locking strictly takes effect.
_Avoid_: Arbitrary year-round salary modification, abrupt lockouts without countdown tooltips or lock icons, hardcoded month offsets vulnerable to timezone shifting.

**Sectioned Mixed Feed & Paid Item Edit Lock**:
In the Items screen `all` filter, items and transactions are presented in two dedicated visual sections: "Active & Pending Budget Items" (`!isPaid`, fully editable and togglable) and "Logged Transactions & Paid Items" (`isPaid === true` and logged transactions). Paid items have the edit action disabled (`🔒 Paid`) to guarantee alignment with linked ledger transaction actuals.
_Avoid_: Permitting arbitrary edits to settled budget items while leaving actual ledger entries orphaned or desynchronized.

**Two-Line Card Clamping & Flexible Container Hardening**:
All item cards and timeline event rows enforce `-webkit-line-clamp: 2` with `overflow: hidden`, `text-overflow: ellipsis`, and `min-width: 0` on flex children to prevent horizontal blowout and maintain uniform card heights across mobile and desktop. Complete notes are revealed via hover tooltips.
_Avoid_: Arbitrary line expansion in cards, flex containers lacking `min-width: 0` that stretch the viewport horizontally on long notes.

**Dynamic Chart Y-Axis Scale**:
SVG balance charts dynamically scale left padding (`paddingLeft`) proportional to the maximum character width of the formatted currency tick labels, using compact metric formatting (`k`/`L`) when values exceed 6 digits to eliminate left digit clipping while preserving graph width.
_Avoid_: Fixed static left margins on charts with large monetary values that clip leading currency symbols or digits.

**Under-Spend Settlement & Remainder Release**:
When logging a spending transaction matching a planned expense for an amount less than planned, the settlement modal prompts the user to either release the difference into overall cash balance (by adjusting planned amount down to actual spent) or retain the remainder as a new pending scheduled item.
_Avoid_: Silent assumption of remainder disposition when settling under-budget spending.

**Compact Chart Y-Axis Formatting & Items Screen Chronological Sorting**:
The SVG Step Line Chart formats Y-axis tick values with the currency symbol and threshold-based compact metric notation: values below 10,000 render as full numbers (e.g. ₹0, ₹100, ₹1000, ₹9500), values from 10,000 to 999,999 use `k` notation (e.g. ₹10k, ₹100k), and values 1,000,000+ use `m` notation (e.g. ₹1m, ₹2.5m). In `ItemsScreen`, planned items and logged transactions are organized chronologically descending (newest / highest day first: Day 31 down to Day 1), and card action buttons replace plain text with accessible SVG icon controls (`EditIcon` and `TrashIcon`).
_Avoid_: Inconsistent number abbreviations, clipping axis labels, unsorted budget item lists, plain text action buttons cluttering compact mobile cards.

**Mobile Engine Port**:
The client-side mathematical simulation subsystem implemented in pure Dart within the Flutter mobile client, providing 1:1 algorithmic parity with the TypeScript/JavaScript engine to deliver zero-latency What-If projections and timeline rendering on physical devices without server round-trips.
_Avoid_: Backend-dependent simulation round-trip, diverging mobile calculation formulas.

**Device Loopback Port Forwarding**:
The development connectivity pattern routing mobile HTTP traffic to the local API server over USB using `adb reverse tcp:4000 tcp:4000`, enabling the physical mobile test device to reach `http://127.0.0.1:4000` directly with an in-app fallback network host configuration.
_Avoid_: Hardcoded developer IP address, Wi-Fi firewall dependency during USB debugging.

**Server Centralized Simulations**:
The authoritative backend calculation pattern where `GET /api/months/:year/:month` executes `@budget/engine`'s `simulate` for both the unified aggregate month and isolated per-account projections (`accountSimulations`). Both web and mobile clients consume these authoritative snapshots, eliminating cross-platform calculation drift.
_Avoid_: Divergent client-side mathematical algorithms across multiple client implementations.

**Strict Salary Window & Credited Lock**:
The security and budget consistency policy enforcing that once salary has been credited for a given month, or whenever the current date falls outside the designated expected salary window, the salary linking and safety floor configuration is strictly locked from edits until the next scheduled window.
_Avoid_: Inadvertent mutation of past or locked salary baselines.

**Predicted Payday**:
The date the next salary is expected, learned by a per-user model from the paydays already logged (ADR 0100). Safe to spend and Details run to the day before it. The salary window and the salary reminder are both set around it. The cycle in force stays open until that salary is logged, even past its stored end date.
_Avoid_: Auto-logged salary, fixed salary date.

**Waiting Cycle**:
The cycle in force once its predicted payday has come and no salary is logged. Its money is not divided by days and nothing is projected (ADR 0100).
_Avoid_: Overdue month, made-up days left.

**Preview Month**:
A month that is over. Plan and Wealth show what happened in it instead of today's figures (ADR 0099).
_Avoid_: Safe to spend in a past month, past net worth.

**Calendar Date Attribution**:
The input convention where all one-time financial records (actual transactions, one-time planned items, transfers, and purchase goals) specify exact calendar dates (`YYYY-MM-DD`), with relative day-of-month (1-31) reserved strictly for monthly recurring items.
_Avoid_: Ambiguous numeric day numbers for non-recurring financial events.

**Unified Response Envelope**:
The universal JSON response wrapper structure (`{ status: 'success' | 'error', timestamp, metadata, data }` or error `{ status: 'error', timestamp, error: { code, message, details }, metadata }`) returned by all API endpoints, providing consistent diagnostics, timing, and machine-readable error codes.
_Avoid_: Ad-hoc unwrapped JSON payloads, divergent status codes and error object shapes.

**Defensive Core**:
The multi-layered backend security firewall that deep-inspects all inbound HTTP parameters and bodies to strictly reject prototype pollution (`__proto__`, `constructor`), script injection (`<script>`), and SQL/traversal probes, while applying secure HTTP response headers and enforcing request body payload limits.
_Avoid_: Unchecked raw request bodies, scattered route-level regex validation.

**Month Lifecycle Module**:
The deep domain service that encapsulates month simulation orchestration, per-account trajectory aggregation, salary credit transactions, and rollover item cloning behind a cohesive, testable interface.
_Avoid_: Monolithic route handlers with leaked simulation loops and scattered database calls.

**Rollover Opening Balance Reconciliation**:
The mathematical adjustment during month rollover ensuring starting balances are not double-penalized. When unpaid planned items are carried forward from month $M$ into month $M+1$, their unspent amounts are added back to the ending balance (or reconciled against today's actual cash balance) before assigning opening balances to accounts in month $M+1$.
_Avoid_: Naively carrying forward projected ending balance while simultaneously copying unpaid items, which double-deducts unfulfilled expenses from the new month.

**Windowed Salary Mutation**:
The lifecycle enforcement where already-credited monthly salary transactions and metadata may only be modified or resubmitted while the current calendar date resides within the active 10-day salary window. Once the window closes, the credit becomes permanently immutable against repeat submissions or accidental edits.
_Avoid_: Unbounded annual edits to historical salary transactions or arbitrary lockouts during the active crediting window.

**Zero-Opening Baseline Default**:
The principle that any active bank account or wallet lacking an explicit opening balance entry in `monthAccountOpenings` for a given month defaults strictly to zero ($0$) opening balance. This preserves complete historical simulation determinism without mutating established aggregate totals or deducting funds from other accounts.
_Avoid_: Auto-rebalancing other accounts or blocking simulation execution on unconfigured accounts.

**User-Directed Carryover Month Creation**:
The creation policy granting the user explicit autonomy over their starting cash when manually instantiating a new budget month. If `carryoverBalance: true` is chosen, the new month automatically inherits the predecessor month's ending cash balance across all accounts; if false, it opens cleanly with zero starting balance ($0$) while preserving predecessor baseline configurations (income amount, safety floor, and salary accounts).
_Avoid_: Forcing a single rigid opening balance behavior upon manual month creation without giving the user the choice.

**Terminal-Only Month Deletion**:
The structural integrity constraint that prohibits deleting non-terminal intermediate months. A user may only delete either the latest month (to roll back or prune an unneeded future planning cycle) or the earliest month (to prune ancient historical data at the tail). Deleting an intermediate past month between two existing months is strictly blocked to prevent broken chronological continuity and corrupted balance trajectories.
_Avoid_: Arbitrary mid-history month deletion, creating chronological voids between active budget periods.

**Automatic Goal Deferral Migration**:
The execution policy in `BudgetExecution` where recording an expenditure that renders an active purchase goal unfeasible in the current budget month automatically migrates the goal's assignment to the subsequent month under status `'deferred'`. If the subsequent month does not yet exist, it is initialized with baseline settings inherited from the current month, preserving user savings intentions without manual re-entry.
_Avoid_: Leaving broken goals in current month timelines or silently dropping unfeasible targets.

**Strict Priority Goal Reservation**:
The allocation discipline where active purchase goals reserve safe surplus strictly in priority order (lowest numerical rank first, ties broken by creation date). If a higher-priority goal cannot be fulfilled within the safe cashflow timeline, lower-priority goals are blocked from skipping ahead to claim funds, ensuring essential targets are not displaced by secondary desires.
_Avoid_: Opportunistic out-of-order goal reservation, equal pro-rata dilution of priority savings.

**Month-Decoupled Tracking**:
The architectural principle establishing that financial tracking never depends on a "month". Every transaction belongs to an account and has a date. A Month (budget period) is an optional wrapper that exists only for users who set up regular income. All reports, ledgers, and balances operate fully with no month existing.
_Avoid_: Month-dependent ledgers, mandatory month containers, orphan transactions outside months.

**Onboarding Gate**:
The mandatory setup checkpoint requiring a new user to create at least one account (with name, type [bank, cash, wallet], opening balance, and opening balance date) before gaining access to the main application.
_Avoid_: Account-less app entry, deferred opening balance, skipped onboarding.

**Income Mode**:
An editable profile setting (`salary`, `irregular`, `both`) establishing whether regular income templates and budget periods are generated, or whether tracking is driven by ad-hoc and planned irregular inflows. Can be changed at any time without mutating or deleting existing transactions.
_Avoid_: One-time signup fork, irreversible user classification.

**Salary Template**:
A versioned entity defining the parameters of a recurring regular income stream (amount, expected credit day, receiving account, period type, effective date). It automatically provisions planned income transactions across a rolling 2-period horizon without requiring manual month creation.
_Avoid_: Manual monthly income setup, unversioned salary updates.

**Salary-to-Salary Cycle**:
A budget period whose calendar boundaries run from the expected salary credit day to the day immediately preceding the next scheduled credit day, serving as an alternative to standard calendar months.
_Avoid_: Rigid calendar month constraint, offset paycheck misalignment.

**Partial Initial Period**:
The initial budget period for a newly registered salaried user, starting on their account opening balance date and running until the conclusion of the active period.
_Avoid_: Retroactive phantom days, artificial full-month backfill.

**Smoothed Monthly Income**:
The annualized trailing 12-month total income divided by 12, providing irregular and seasonal earners with a dependable normalized benchmark for calculating runway and planning commitments.
_Avoid_: Static arbitrary averages, month-to-month volatility distortion.

**Emergency Runway**:
The liquidity endurance metric calculated as total current cash divided by average monthly spending over the trailing 12-month period, expressed in months of coverage.
_Avoid_: Month-end savings rate for irregular earners, division-by-zero crashes.

**Continuous Tracking Timeline**:
The unbroken flow of financial reality where transactions simply have accounts and dates. Financial tracking never resets, halts, or splits into disjointed containers. Schedulers advance cycles automatically upon salary deposit without user intervention.
_Avoid_: Month-by-month resets, manual rollover ceremonies, period containers.

**Review Period (Historical Archive)**:
A closed, read-only scorecard and audit snapshot of a completed budget cycle or calendar month. Preserved for inspection, analytics, and historical review, rather than acting as an operational gatekeeper.
_Avoid_: Active month container, manual rollover milestone, editable past period.

**Read-Only Period Review Mode**:
An application-wide view state entered when a past period is selected from the header dropdown. Shows the period's historical step-line balance curve, settled transactions, period closing balances, completed transfers, and achieved goals. All transaction creation and mutation controls are disabled to guarantee immutable audit fidelity.
_Avoid_: In-place historical mutations, backdated budget distortion, disjointed review modals.








