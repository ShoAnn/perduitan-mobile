# Database

## Overview

All data lives in a local SQLite database named `perduitan.db` (see `DATABASE_NAME` in `src/db/schema.ts`), opened by `SQLiteProvider` in the root layout. `migrateDbIfNeeded` runs once before the app renders and:

- sets `PRAGMA journal_mode = WAL`
- enables `PRAGMA foreign_keys = ON`
- creates tables and seed data on first launch
- applies forward/resumable schema changes guarded by schema inspection
- records `PRAGMA user_version = 3` (`DATABASE_VERSION`)

Preferences that are not relational (language, theme, shared-receipt mode, history toggle) live in `expo-sqlite/kv-store`, keyed as `app.language`, `app.themeMode`, `app.sharedReceiptKind`, and `history.showArchivedAccounts`.

## Schema

### `accounts`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL` | |
| `type` | `TEXT NOT NULL` | Checked against `checking`, `savings`, `credit_card`, `cash`, `investment` |
| `currency` | `TEXT NOT NULL DEFAULT 'IDR'` | `CHECK (length(currency) = 3)` ISO 4217 code |
| `created_at` | `TEXT NOT NULL` | ISO 8601 timestamp |
| `archived_at` | `TEXT` | Set on soft delete; `NULL` means active |

### `categories`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL COLLATE NOCASE` | |
| `kind` | `TEXT NOT NULL` | `income` or `expense` |
| `created_at` | `TEXT NOT NULL` | ISO 8601 timestamp |
| `archived_at` | `TEXT` | Set on soft delete |

A partial unique index `categories_active_name_unique` enforces case-insensitive uniqueness of `name` only among active rows (`WHERE archived_at IS NULL`), so a name can be reused after archiving. Duplicate writes surface as a SQLite `UNIQUE constraint failed` error, detected by `isUniqueConstraintError` in `src/db/errors.ts`.

### `transactions`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `account_id` | `INTEGER NOT NULL` | References `accounts(id)` with `ON DELETE RESTRICT` |
| `category_id` | `INTEGER` | References `categories(id)` with `ON DELETE SET NULL`; nullable (uncategorized) |
| `amount_cents` | `INTEGER NOT NULL` | Signed cents: positive = money in, negative = money out |
| `description` | `TEXT` | |
| `bank` | `TEXT` | Wallet/bank/merchant label; receipt scans set this to the detected provider |
| `occurred_on` | `TEXT NOT NULL` | Local date, `YYYY-MM-DD` |
| `created_at` | `TEXT NOT NULL` | ISO 8601 timestamp |
| `updated_at` | `TEXT NOT NULL` | ISO 8601 timestamp |

Index: `transactions_account_date ON transactions (account_id, occurred_on DESC)`.

## Migrations and seed data

Migration strategy in `migrateDbIfNeeded`:

1. **Version 0 -> 1** (inside an exclusive transaction): create all three tables, seed starter data, stamp `user_version = 1`.
2. **Categories `archived_at` repair**: if the `categories` table lacks `archived_at`, rebuild it in a transaction with foreign keys temporarily disabled, copy rows, create the partial unique index, and stamp `DATABASE_VERSION`.
3. **Transactions `bank` column**: if `transactions` lacks `bank`, run `ALTER TABLE transactions ADD COLUMN bank TEXT`.
4. Finally stamp `PRAGMA user_version = 3`.

The later repairs are guarded by table introspection rather than only the version number, so a database with a mis-stamped version is still repaired. To change the schema, bump `DATABASE_VERSION` and add a guarded block following the same pattern.

Seed data on first launch:

- Savings account named `Tabungan` in `IDR`.
- Income categories: `salary`, `commission/gig`, `passive income`, `investment return`.
- Expense categories: `Housing`, `Utilities`, `Groceries`, `Dining Out`, `Transportation`, `Healthcare`, `Entertainment`, `Shopping`, `Savings`, `Miscellaneous`.

Seeded names are treated as stable keys for translation (`src/utils/category-names.ts`) and receipt category suggestions (`src/utils/receipt-parser.ts`).

## Deletes

- **Accounts**: `archiveAccount` stamps `archived_at`. `listAccounts` returns active rows only; `listAllAccounts` includes archived rows for history filters and edit/transaction forms.
- **Categories**: `archiveCategory` stamps `archived_at`. Active lists hide it, but existing transactions keep their `category_id`; `countTransactionsByCategory` is used to warn before archiving.
- **Transactions**: `deleteTransaction` removes the row permanently and throws if no row matched.

## Query modules

### `src/db/accounts.ts`

- `getAccountById(db, id)` — fetch by id (including archived)
- `addAccount(db, { name, type, currency? })` — insert with default `IDR` and null `archived_at`, returns the row
- `listAccounts(db)` — active only, ordered by name (NOCASE)
- `listAllAccounts(db)` — all accounts for historical references
- `updateAccount(db, id, { name, type, currency })` — replaces mutable fields
- `archiveAccount(db, id)` — soft delete

### `src/db/categories.ts`

- `listCategories(db)` — active only, ordered by name
- `getCategoryById(db, id)` — includes archived
- `insertCategory(db, { name, kind })` — trims name; throws on duplicate active name
- `updateCategory(db, id, { name, kind })` - trims name
- `archiveCategory(db, id)` — soft delete
- `countTransactionsByCategory(db, id)` — transaction count for a category

### `src/db/transactions.ts`

- `getLastUsedAccountId(db)` — account id of the newest transaction on a still-active account, else `null`
- `getAccountBalance(db, accountId)` — `SUM(amount_cents)`, defaults to 0
- `listTransactions(db)` — all transactions joined with account and category names, ordered by `occurred_on DESC, created_at DESC, id DESC`
- `getTransactionById(db, id)` — single joined transaction or `null`
- `insertTransaction(db, TransactionCreate)` — returns the new id
- `updateTransaction(db, id, TransactionUpdate)` — replaces mutable fields, updates `updated_at`, throws if missing
- `deleteTransaction(db, id)` — hard delete, throws if missing

## Utilities

- `clear-db.ts` opens `perduitan.db` and deletes all rows from `transactions`, `categories`, and `accounts` synchronously. It does not reset the schema or `user_version` (seeded rows will not come back until a fresh install).
- `src/utils/transactions.ts` provides pure helpers used by forms and tests: `toDateString` (local `YYYY-MM-DD`), `parseEditableDate` / `formatEditableDate`, `formatAmountWithSeparators`, `parseAmountToCents`, `formatCentsForEditing`, and `buildExpensePayload`.
