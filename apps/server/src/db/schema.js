import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// 1. Users Table (Stripped 'username' to keep strictly auth/profile core)
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'), // null: signs in with Google only (ADR 0107)
  // The connected Google account: its permanent id, and its address, only to show (ADR 0107)
  googleSub: text('google_sub').unique('users_google_sub_unique'),
  googleEmail: text('google_email'),
  // Logins carry this number; raising it cancels every login made before (ADR 0081)
  sessionVersion: integer('session_version').default(0).notNull(),
  // When a code sent to this email was last typed back (ADR 0092). Null: never confirmed.
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// 2. Unified Accounts Table (Consolidated bank_accounts and wallets)
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(), // 'bank' | 'wallet' | 'cash' | 'credit_card'
    subtype: text('subtype').default('checking').notNull(), // checking, savings, salary, cash, prepaid, digital, other
    institution: text('institution').default('').notNull(),
    accountNumberMasked: text('account_number_masked').default('').notNull(),
    openingBalance: bigint('opening_balance', { mode: 'number' }).default(0).notNull(),
    openingBalanceDate: text('opening_balance_date'),
    currentBalance: bigint('current_balance', { mode: 'number' }).default(0).notNull(),
    minimumBalance: bigint('minimum_balance', { mode: 'number' }).default(0).notNull(),
    isPrimary: boolean('is_primary').default(false).notNull(),
    isArchived: boolean('is_archived').default(false).notNull(),
    color: text('color').default('#09090b').notNull(),
    // Credit cards only (ADR 0070). A card's balance is negative: what you owe.
    creditLimit: bigint('credit_limit', { mode: 'number' }),
    statementDay: integer('statement_day'), // bill generation day, 1-31, set by the user
    dueDay: integer('due_day'), // payment due day, 1-31, set by the user
    payFromAccountId: uuid('pay_from_account_id'), // default account that pays the bill
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_accounts_user').on(table.userId, table.isArchived)
  ]
);

// 3. Months Table (Stripped income_credit_day, consolidated salary_account_id)
export const months = pgTable(
  'months',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    year: integer('year').notNull(),
    month: integer('month').notNull(), // 1 - 12
    startDate: text('start_date'), // 'YYYY-MM-DD'
    endDate: text('end_date'), // 'YYYY-MM-DD'
    openingBalance: bigint('opening_balance', { mode: 'number' }).default(0).notNull(),
    incomeAmount: bigint('income_amount', { mode: 'number' }).default(0).notNull(),
    incomeCreditDate: text('income_credit_date'),
    safetyFloor: bigint('safety_floor', { mode: 'number' }).default(0).notNull(),
    unplannedAllowance: bigint('unplanned_allowance', { mode: 'number' }).default(0).notNull(),
    currencySymbol: text('currency_symbol').default('₹').notNull(),
    salaryAccountId: uuid('salary_account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    isSalaryCredited: boolean('is_salary_credited').default(false).notNull(),
    salaryCreditedDate: text('salary_credited_date'),
    isClosed: boolean('is_closed').default(false).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closingBalances: jsonb('closing_balances'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    uniqueIndex('uq_user_year_month').on(table.userId, table.year, table.month),
    index('idx_months_user_lookup').on(table.userId, table.year, table.month)
  ]
);

// 4. Month Account Openings (Normalized Starting Balances)
export const monthAccountOpenings = pgTable(
  'month_account_openings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    monthId: uuid('month_id')
      .references(() => months.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: uuid('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    amount: bigint('amount', { mode: 'number' }).default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_openings_month').on(table.monthId),
    uniqueIndex('uq_openings_month_account').on(table.monthId, table.accountId)
  ]
);

// 5. Items Table (Planned Budget Items, date-driven, stripped day/dayOfMonth/originalDay/originalDate/accountType/bankAccountId/walletId)
export const items = pgTable(
  'items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    monthId: uuid('month_id')
      .references(() => months.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull(), // 'one-time', 'recurring'
    name: text('name').notNull(),
    category: text('category').default('General').notNull(),
    priority: integer('priority').default(0).notNull(),
    isFixed: boolean('is_fixed').default(false).notNull(),
    isIncome: boolean('is_income').default(false).notNull(),
    isPaid: boolean('is_paid').default(false).notNull(),
    amount: bigint('amount', { mode: 'number' }).default(0).notNull(),
    date: text('date').notNull(), // 'YYYY-MM-DD'
    accountId: uuid('account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_items_month').on(table.monthId),
    index('idx_items_user').on(table.userId)
  ]
);

// 6. Transfers Table (Consolidated sourceAccountId and destinationAccountId)
export const transfers = pgTable(
  'transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    monthId: uuid('month_id').references(() => months.id, {
      onDelete: 'set null'
    }),
    date: text('date').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    sourceAccountId: uuid('source_account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    destinationAccountId: uuid('destination_account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    note: text('note').default('').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_transfers_month').on(table.monthId),
    index('idx_transfers_user_date').on(table.userId, table.date)
  ]
);

// 7. Transactions Table (Unified Financial Entity)
export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    monthId: uuid('month_id').references(() => months.id, {
      onDelete: 'set null'
    }),
    name: text('name').default('').notNull(),
    status: text('status').default('successful').notNull(), // 'planned', 'successful', 'cancelled'
    origin: text('origin').default('spot').notNull(), // 'spot', 'planned', 'goal', 'salary'
    amount: bigint('amount', { mode: 'number' }).notNull(), // effective/actual amount (positive = expense/debit, negative = refund/credit)
    date: text('date').notNull(), // effective/actual date 'YYYY-MM-DD'
    plannedAmount: bigint('planned_amount', { mode: 'number' }),
    plannedDate: text('planned_date'),
    category: text('category').default('Other').notNull(),
    note: text('note').default('').notNull(),
    // Optional place tag ("Big Bazaar", "Office canteen"); null when not set
    location: text('location'),
    locationLat: doublePrecision('location_lat'),
    locationLng: doublePrecision('location_lng'),
    isIncome: boolean('is_income').default(false).notNull(),
    recurrence: text('recurrence'), // 'monthly', etc. (for template compatibility)
    // A recurring plan: the day of the month it falls on, the series its occurrences share,
    // and Fixed (an unpaid one carries into the next cycle) or Variable (it drops)
    recurrenceDay: integer('recurrence_day'),
    seriesId: uuid('series_id'),
    isFixed: boolean('is_fixed').default(true).notNull(),
    accountId: uuid('account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    destinationAccountId: uuid('destination_account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    goalId: uuid('goal_id').references(() => goals.id, {
      onDelete: 'set null'
    }),
    // Domain & Migration Mappings:
    legacyItemId: uuid('legacy_item_id'),
    plannedItemId: uuid('planned_item_id').references(() => items.id, {
      onDelete: 'set null'
    }),
    refundTargetTransactionId: uuid('refund_target_transaction_id'),
    transferId: uuid('transfer_id').references(() => transfers.id, {
      onDelete: 'set null'
    }),
    // Held & Lent (pass-through) money: origin held_in | held_return | lent_out | lent_repaid
    personFundId: uuid('person_fund_id').references(() => personFunds.id, {
      onDelete: 'set null'
    }),
    // Money put into or taken out of a holding (ADR 0101). No foreign key: once the holding is deleted
    // these entries still aren't investments waiting to be added to one.
    holdingId: uuid('holding_id'),
    holdingRole: text('holding_role'), // 'buy' | 'back' | 'gain' | 'payout'
    holdingMoveId: uuid('holding_move_id'), // shared by the rows of one sale
    holdingAt: timestamp('holding_at', { withTimezone: true }), // when it changed the value; null: the typed value had it
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_transactions_month').on(table.monthId),
    index('idx_transactions_month_status').on(table.monthId, table.status),
    index('idx_transactions_user_date').on(table.userId, table.date),
    index('idx_transactions_account_date').on(table.accountId, table.date),
    index('idx_transactions_user_status_date').on(table.userId, table.status, table.date),
    index('idx_transactions_dest_account').on(table.destinationAccountId),
    index('idx_transactions_goal').on(table.goalId),
    index('idx_transactions_month_origin_status').on(table.monthId, table.origin, table.status),
    index('idx_transactions_person_fund').on(table.personFundId)
  ]
);

// 7b. Person Funds (Held & Lent money): someone else's money you hold, or your money someone holds.
// The outstanding amount is derived from linked pass-through transactions, never stored.
export const personFunds = pgTable(
  'person_funds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    personName: text('person_name').notNull(),
    direction: text('direction').notNull(), // 'held' (you owe it back) | 'lent' (they owe you)
    note: text('note').default('').notNull(),
    expectedSettleDate: text('expected_settle_date'), // 'YYYY-MM-DD'
    status: text('status').default('open').notNull(), // 'open' | 'settled'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_person_funds_user').on(table.userId, table.status)
  ]
);

// 7c. Card Statements (ADR 0070): one bill per card per billing cycle.
// Generated as a draft on the statement day from the card's ledger, then confirmed
// (or corrected) by the user. Payments are transfers into the card and are derived.
export const cardStatements = pgTable(
  'card_statements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: uuid('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    cycleStart: text('cycle_start').notNull(), // 'YYYY-MM-DD'
    cycleEnd: text('cycle_end').notNull(), // statement (bill generation) date
    dueDate: text('due_date').notNull(),
    newSpend: bigint('new_spend', { mode: 'number' }).default(0).notNull(), // net spend in this cycle
    computedAmount: bigint('computed_amount', { mode: 'number' }).default(0).notNull(), // owed on the statement date
    statementAmount: bigint('statement_amount', { mode: 'number' }), // confirmed by the user
    minimumDue: bigint('minimum_due', { mode: 'number' }),
    status: text('status').default('draft').notNull(), // 'draft' | 'open' | 'paid' | 'carried'
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    uniqueIndex('uq_card_statement_cycle').on(table.accountId, table.cycleEnd),
    index('idx_card_statements_user').on(table.userId, table.accountId)
  ]
);

// 8. Goals Table (Target Purchases)
export const goals = pgTable(
  'goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    monthId: uuid('month_id')
      .references(() => months.id, { onDelete: 'cascade' }), // empty for a user without months (ADR 0082)
    name: text('name').notNull(),
    targetAmount: bigint('target_amount', { mode: 'number' }).notNull(),
    targetDate: text('target_date'),
    status: text('status').default('logged').notNull(), // 'logged', 'scheduled', 'achieved', 'dropped'
    deferredReason: text('deferred_reason'),
    priority: integer('priority').default(0).notNull(),
    fundingAccountId: uuid('funding_account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_goals_month').on(table.monthId)
  ]
);

// 9. Salary Templates Table (Recurring Fixed Income Specification)
export const salaryTemplates = pgTable(
  'salary_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    expectedCreditDay: integer('expected_credit_day').default(1).notNull(),
    receivingAccountId: uuid('receiving_account_id').references(() => accounts.id, {
      onDelete: 'set null'
    }),
    periodType: text('period_type').default('calendar_month').notNull(), // 'calendar_month' | 'salary_cycle'
    effectiveDate: text('effective_date').notNull(), // 'YYYY-MM-DD'
    isActive: boolean('is_active').default(true).notNull(),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('idx_salary_templates_user').on(table.userId, table.isActive)
  ]
);

// 10. Settings Table (Profile Preferences & Income Mode)
export const settings = pgTable('settings', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  incomeMode: text('income_mode').default('salary').notNull(), // 'salary' | 'irregular' | 'both'
  periodType: text('period_type').default('calendar_month').notNull(), // 'calendar_month' | 'salary_cycle'
  defaultIncomeAmount: bigint('default_income_amount', { mode: 'number' }).default(0).notNull(),
  defaultIncomeCreditDay: integer('default_income_credit_day').default(1).notNull(),
  defaultSafetyFloor: bigint('default_safety_floor', { mode: 'number' }).default(0).notNull(),
  defaultUnplannedAllowance: bigint('default_unplanned_allowance', { mode: 'number' }).default(0).notNull(),
  dueWindowDays: integer('due_window_days').default(3).notNull(),
  currencySymbol: text('currency_symbol').default('₹').notNull(),
  defaultSalaryAccountId: uuid('default_salary_account_id').references(() => accounts.id, {
    onDelete: 'set null'
  }),
  aiAssistantEnabled: boolean('ai_assistant_enabled').default(false).notNull(),
  theme: text('theme').default('system').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

// Detected Transactions (ADR 0078): bank SMS / email suggestions, not ledger rows until confirmed
export const detections = pgTable(
  'detections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
    source: text('source').notNull(), // 'sms' | 'gmail' | 'notification'
    fingerprint: text('fingerprint').notNull(),
    direction: text('direction').notNull(), // 'debit' | 'credit'
    amount: bigint('amount', { mode: 'number' }).notNull(), // minor units, positive
    currency: text('currency').default('INR').notNull(),
    txnDate: text('txn_date').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    bankCode: text('bank_code'),
    last4: text('last4'),
    instrument: text('instrument'), // 'account' | 'card'
    counterparty: text('counterparty').default('').notNull(),
    reference: text('reference'),
    balanceAfter: bigint('balance_after', { mode: 'number' }),
    status: text('status').default('pending').notNull(), // pending | confirmed | ignored | merged
    mergedIntoId: uuid('merged_into_id'),
    transactionId: uuid('transaction_id').references(() => transactions.id, { onDelete: 'set null' }),
    snippet: text('snippet').default('').notNull(),
    // Bank-to-bank transfer hints: the other account's digits from the message,
    // and the user's own account they point at (or the paired credit/debit's).
    isTransfer: boolean('is_transfer').default(false).notNull(),
    otherLast4: text('other_last4'),
    otherAccountId: uuid('other_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    // Where the phone was when the alert arrived (only when location is allowed)
    locationLat: doublePrecision('location_lat'),
    locationLng: doublePrecision('location_lng'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    uniqueIndex('uq_detections_user_fingerprint').on(table.userId, table.fingerprint),
    index('idx_detections_user_status').on(table.userId, table.status, table.receivedAt)
  ]
);

// Banks the user confirmed after the phone scanned their SMS inbox (ADR 0078)
export const userBanks = pgTable(
  'user_banks',
  {
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
    bankCode: text('bank_code').notNull(),
    senderHeaders: text('sender_headers').array().default([]).notNull(),
    status: text('status').default('tracked').notNull(), // 'tracked' | 'ignored'
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [uniqueIndex('uq_user_banks').on(table.userId, table.bankCode)]
);

// Revocable device tokens that may only post and answer detections (ADR 0078)
export const captureTokens = pgTable('capture_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  deviceName: text('device_name').default('').notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

// Read-only Gmail access a user gave for bank emails (ADR 0105)
export const gmailConnections = pgTable('gmail_connections', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  refreshTokenEnc: text('refresh_token_enc').notNull(), // encrypted (domain/gmailService.js)
  status: text('status').default('active').notNull(), // 'active' | 'broken' (Google refuses the token)
  connectedAt: timestamp('connected_at', { withTimezone: true }).defaultNow().notNull(),
  checkedUntil: timestamp('checked_until', { withTimezone: true }).defaultNow().notNull(), // mail up to here is read
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true })
});

// Codes sent by email, waiting to be typed back (ADR 0092). One per key, which names what it is for.
export const emailCodes = pgTable('email_codes', {
  key: text('key').primaryKey(),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').default(0).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
});

// 12. Profiles and following (ADR 0094): only a person who made a profile can follow or be followed.
export const profiles = pgTable('profiles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  handle: text('handle').notNull().unique(), // lower case, without the @
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const follows = pgTable(
  'follows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    followerId: uuid('follower_id').references(() => profiles.userId, { onDelete: 'cascade' }).notNull(),
    followedId: uuid('followed_id').references(() => profiles.userId, { onDelete: 'cascade' }).notNull(),
    status: text('status').default('pending').notNull(), // 'pending' | 'accepted' (by the followed person)
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    uniqueIndex('uq_follows_pair').on(table.followerId, table.followedId),
    index('idx_follows_followed').on(table.followedId)
  ]
);

// Which of the followed person's Held & Lent records are about this follower. The follower sees
// what is outstanding on them and nothing else. Goes away with the follow.
export const followRecords = pgTable(
  'follow_records',
  {
    personFundId: uuid('person_fund_id').primaryKey().references(() => personFunds.id, { onDelete: 'cascade' }),
    followId: uuid('follow_id').references(() => follows.id, { onDelete: 'cascade' }).notNull()
  },
  (table) => [index('idx_follow_records_follow').on(table.followId)]
);

// 13. Holdings (ADR 0098): investments, other assets and loans that no account shows, at the
// value the user last typed. The balance sheet adds them to what the ledger knows.
export const holdings = pgTable(
  'holdings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
    kind: text('kind').notNull(), // 'investment' | 'asset' | 'loan'
    type: text('type').notNull(), // HOLDING_TYPES in the engine
    name: text('name').notNull(),
    value: bigint('value', { mode: 'number' }).notNull(), // worth now, or still owed on a loan
    valuedOn: text('valued_on').notNull(), // 'YYYY-MM-DD', the day the value was typed
    monthlyIncome: bigint('monthly_income', { mode: 'number' }).default(0).notNull(), // rent, interest, dividends
    rate: doublePrecision('rate'), // a loan's yearly interest in percent
    // Investment entries up to this day are part of the value (null: none are)
    coversEntriesTo: text('covers_entries_to'),
    cost: bigint('cost', { mode: 'number' }), // paid outside the linked entries (null: not known)
    valueSetAt: timestamp('value_set_at', { withTimezone: true }), // entries linked after this move the value
    closedMoveId: uuid('closed_move_id'), // the sale that ended it
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [index('idx_holdings_user').on(table.userId)]
);

// Relations Definitions
export const usersRelations = relations(users, ({ many, one }) => ({
  accounts: many(accounts),
  months: many(months),
  items: many(items),
  transactions: many(transactions),
  transfers: many(transfers),
  goals: many(goals),
  salaryTemplates: many(salaryTemplates),
  personFunds: many(personFunds),
  cardStatements: many(cardStatements),
  settings: one(settings)
}));

export const accountsRelations = relations(accounts, ({ one, many }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
  items: many(items),
  transactions: many(transactions, { relationName: 'sourceAccountTransactions' }),
  incomingTransactions: many(transactions, { relationName: 'destinationAccountTransactions' }),
  transfersAsSource: many(transfers, { relationName: 'sourceAccountTransfers' }),
  transfersAsDestination: many(transfers, { relationName: 'destinationAccountTransfers' }),
  goals: many(goals)
}));

export const monthsRelations = relations(months, ({ one, many }) => ({
  user: one(users, { fields: [months.userId], references: [users.id] }),
  salaryAccount: one(accounts, { fields: [months.salaryAccountId], references: [accounts.id] }),
  accountOpenings: many(monthAccountOpenings),
  items: many(items),
  transactions: many(transactions),
  transfers: many(transfers),
  goals: many(goals)
}));

export const monthAccountOpeningsRelations = relations(monthAccountOpenings, ({ one }) => ({
  month: one(months, { fields: [monthAccountOpenings.monthId], references: [months.id] }),
  account: one(accounts, { fields: [monthAccountOpenings.accountId], references: [accounts.id] })
}));

export const itemsRelations = relations(items, ({ one, many }) => ({
  user: one(users, { fields: [items.userId], references: [users.id] }),
  month: one(months, { fields: [items.monthId], references: [months.id] }),
  account: one(accounts, { fields: [items.accountId], references: [accounts.id] }),
  transactions: many(transactions)
}));

export const transfersRelations = relations(transfers, ({ one }) => ({
  user: one(users, { fields: [transfers.userId], references: [users.id] }),
  month: one(months, { fields: [transfers.monthId], references: [months.id] }),
  sourceAccount: one(accounts, { fields: [transfers.sourceAccountId], references: [accounts.id], relationName: 'sourceAccountTransfers' }),
  destinationAccount: one(accounts, { fields: [transfers.destinationAccountId], references: [accounts.id], relationName: 'destinationAccountTransfers' })
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  user: one(users, { fields: [transactions.userId], references: [users.id] }),
  month: one(months, { fields: [transactions.monthId], references: [months.id] }),
  account: one(accounts, { fields: [transactions.accountId], references: [accounts.id], relationName: 'sourceAccountTransactions' }),
  destinationAccount: one(accounts, { fields: [transactions.destinationAccountId], references: [accounts.id], relationName: 'destinationAccountTransactions' }),
  goal: one(goals, { fields: [transactions.goalId], references: [goals.id] }),
  plannedItem: one(items, { fields: [transactions.plannedItemId], references: [items.id] }),
  transfer: one(transfers, { fields: [transactions.transferId], references: [transfers.id] }),
  personFund: one(personFunds, { fields: [transactions.personFundId], references: [personFunds.id] })
}));

export const cardStatementsRelations = relations(cardStatements, ({ one }) => ({
  user: one(users, { fields: [cardStatements.userId], references: [users.id] }),
  account: one(accounts, { fields: [cardStatements.accountId], references: [accounts.id] })
}));

export const personFundsRelations = relations(personFunds, ({ one, many }) => ({
  user: one(users, { fields: [personFunds.userId], references: [users.id] }),
  transactions: many(transactions)
}));

export const goalsRelations = relations(goals, ({ one, many }) => ({
  user: one(users, { fields: [goals.userId], references: [users.id] }),
  month: one(months, { fields: [goals.monthId], references: [months.id] }),
  fundingAccount: one(accounts, { fields: [goals.fundingAccountId], references: [accounts.id] }),
  transactions: many(transactions)
}));

export const settingsRelations = relations(settings, ({ one }) => ({
  user: one(users, { fields: [settings.userId], references: [users.id] }),
  defaultSalaryAccount: one(accounts, { fields: [settings.defaultSalaryAccountId], references: [accounts.id] })
}));

export const salaryTemplatesRelations = relations(salaryTemplates, ({ one }) => ({
  user: one(users, { fields: [salaryTemplates.userId], references: [users.id] }),
  receivingAccount: one(accounts, { fields: [salaryTemplates.receivingAccountId], references: [accounts.id] })
}));
