# Architecture

## Stack

- **Expo SDK 58** with React Native 0.88 and React 19.3
- **Expo Router** file-based navigation (`src/app/`)
- **expo-sqlite** for all persistent data, including key-value preferences via `expo-sqlite/kv-store`
- **react-i18next** with bundled English and Indonesian translations
- **expo-mlkit-ocr** for on-device receipt OCR
- **expo-share-intent** for receiving shared receipt images
- **react-native-svg** for icons and the analytics donut chart

State is local-only. The app does not call the HTTP API described in `openapi.yaml`; the SQLite query functions and TypeScript types in `src/db/` and `src/types/api.ts` mirror that API contract.

## Directory layout

| Path | Purpose |
| --- | --- |
| `src/app/` | Expo Router screens and layouts |
| `src/app/_layout.tsx` | Root stack, `SQLiteProvider`, `ShareIntentProvider`, theme provider |
| `src/app/+native-intent.ts` | Routes iOS share-intent deeplinks to `/shared-receipt` |
| `src/components/` | Shared UI (`ActionButton`, themed text/view) |
| `src/components/form/` | Form controls: text field, select field, category select, option picker, numeric keypad, panel header |
| `src/constants/theme.ts` | Light/dark color tokens, font stacks, spacing scale, `MaxContentWidth` |
| `src/db/` | SQLite schema, migrations, queries |
| `src/hooks/` | Theme mode, color scheme hooks |
| `src/i18n/` | i18next setup and `en`/`id` locale JSON |
| `src/stores/` | Module-level caches exposed to React via `useSyncExternalStore` |
| `src/types/api.ts` | Account, category, and transaction request/response types |
| `src/utils/` | Formatting, amount/date parsing, receipt OCR and parsing pipeline |
| `src/global.css` | Web font variables used by the theme |
| `plugins/with-no-splash.js` | Config plugin removing the native splash screen on Android |
| `openapi.yaml` | Finance API contract used as the data model reference for local types |
| `clear-db.ts` | Standalone helper that deletes all rows (keeps schema and `user_version`) |

## Routes

| Route | File | Purpose |
| --- | --- | --- |
| `/` | `index.tsx` | Home: last-used account balance, add income/expense buttons, history link, accounts modal (switch, edit, two-tap archive) |
| `/add-income` | `add-income.tsx` | Income form; accepts prefill params (`accountId`, `amount`, `occurredOn`, `description`, `categoryName`, `bank`, `scanned`, `scanNotice`) |
| `/add-expense` | `add-expense.tsx` | Expense form; accepts the same prefill params as `/add-income` |
| `/new-category` | `new-category.tsx` | Modal form for creating an expense or income category |
| `/manage-categories` | `manage-categories.tsx` | Inline editor/list for renaming, re-kinding, and archiving categories |
| `/add-account` | `add-account.tsx` | Create an account (name, type, currency); on success replaces route with `/add-income?accountId=...` |
| `/edit-account` | `edit-account.tsx` | Edit account by `id` query param |
| `/history` | `history.tsx` | Transaction list with expense/income tabs, month and account filters, archived-account toggle |
| `/transaction/[id]` | `transaction/[id].tsx` | Transaction details and edit button |
| `/edit-transaction` | `edit-transaction.tsx` | Edit fields of a transaction by `id`; delete with two-tap confirm |
| `/analytics` | `analytics.tsx` | Expense/income category donut chart with selectable legend |
| `/settings` | `settings.tsx` | Language and appearance |
| `/shared-receipt` | `shared-receipt.tsx` | Landing screen for images shared into the app; parses on-screen with a loading indicator, previews fields, asks expense vs income |
| `/edit-receipt` | `edit-receipt.tsx` | Kind-neutral `TransactionForm` (`receiptEdit` mode: no category selector, no insert); saving dismisses back to `/shared-receipt` with the edited fields as params |

The root stack is rendered inside `SQLiteProvider`, which suspends on `migrateDbIfNeeded` with a spinner fallback. `ShareIntentRedirect` lives inside the provider so Android share intents only redirect once the database and navigator are ready.

## State and data flow

All database reads go through `src/db/*.ts` using the `SQLiteDatabase` from `useSQLiteContext()`. Screens query SQLite directly for transaction lists, details, and balances.

Three stores cache values that many screens need:

- `src/stores/accounts.ts` — active accounts; `refreshAccounts(db)` deduplicates concurrent loads, `useAccounts(db)` subscribes via `useSyncExternalStore`.
- `src/stores/categories.ts` — active categories plus mutations (`addCategory`, `updateCategory`, `archiveCategory`) that refresh the cache; `hasCategoryName` does case-insensitive duplicate checks.
- `src/stores/last-used-account.ts` — id of the account of the most recent transaction on an active account; `refreshLastUsedAccountId(db)` is called after saving transactions and archiving accounts.

Transaction amounts are stored as signed integer cents: positive for income, negative for expense. Forms take a positive major-unit input and apply the sign when building the payload (`buildExpensePayload` negates; income uses `Math.abs`).

Account balances are computed on demand as `SUM(amount_cents)` per account id. The last-used account defaults forms to the account of the newest active transaction, falling back to the first active account.

## Forms and bottom panels

Add/edit forms use a single exclusive `activePanel` state (`amount`, `account`, `category`, `description`, or `null`) so the numeric keypad and option pickers never overlap. Back rule (permanent, see `AGENTS.md`): while any custom picker/selector/panel is open, the first back press (hardware, header, or gesture) only dismisses it via `useDismissOnBack` (`src/hooks/use-dismiss-on-back.ts`); the next press navigates. React Native `Modal`s satisfy the rule via `onRequestClose`. Tapping the header camera icon starts receipt OCR. Date fields edit inline as `YYYY-MM-DD` and validate on blur/submit. After scanning, filled fields fade a highlight border in briefly (`playScanGlow`: ~150 ms fade in, 250 ms hold, 350 ms fade out).

Select UI uses a bottom `OptionPicker` panel matching the keypad height (260 by default), with an optional "Add account"/"Add category" row, rather than a modal list. Settings uses an inline dropdown menu that expands below the field.

Validation and destructive actions:

- Amount must be > 0; an account is required to save; date must match `YYYY-MM-DD`.
- Transaction deletion is permanent and uses a two-tap confirm in the header. Categories and accounts are soft-deleted (archived) with a two-tap confirm (categories show how many transactions still reference them).
- Archived accounts stay visible in history filters and transaction forms via `listAllAccounts`, marked with an `(archived)` suffix.

## History and analytics

- History defaults its account filter to the last-used account until the user explicitly chooses an account or "All Accounts". Filters: expense vs income tab, month (`All time` or `YYYY-MM`), account picker with a `Show archived` switch persisted under `history.showArchivedAccounts`.
- The list is grouped into day headers (`formatDayLabel` adds Today/Yesterday) and shows category, signed currency amount, and description.
- Analytics aggregates all transactions into expense or income category buckets, orders slices by amount, renders an SVG donut with up to 12 slice colors (cycled if there are more categories), and lets the center readout and legend show an individual slice.

## Theming and localization

- `src/constants/theme.ts` defines `Colors.light` and `Colors.dark` tokens: `text`, `background`, `backgroundElement`, `backgroundSelected`, `textSecondary`, `positive`, `negative`, `accent`, plus spacing (`Spacing`) and `MaxContentWidth = 800`.
- `useTheme()` resolves the active token set from `useColorScheme()`.
- Theme mode is persisted under `app.themeMode` (`system`, `light`, `dark`) and applied with `Appearance.setColorScheme` before first render to avoid a flash.
- i18n resources are bundled and initialized synchronously (`initAsync: false`), so no first-render suspense is needed. Language is persisted at `app.language`; the initial value prefers the saved choice, then the device locale, then English.
- Seeded category names are stored in English as stable keys and translated for display by `categoryLabel`; user-created categories display sentence-cased as entered.

## UI/UX conventions

- Layouts constrain content to `MaxContentWidth` (800 px) or form width 520 px, and use `SafeAreaView` with bottom/left/right edges.
- Pressable feedback is typically opacity 0.7–0.8; disabled states use opacity 0.6.
- Android hardware back on the home screen requires a second press within 2 seconds (`ToastAndroid` feedback).
- Icons use inline SVG (`react-native-svg`) or simple glyph characters; no icon font package.
- Accessibility labels are provided via i18n keys for interactive controls, tabs, and rows.
