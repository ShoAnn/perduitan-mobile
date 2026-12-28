# Receipt scanning

Receipt scanning turns a photo of an Indonesian wallet or QRIS receipt into prefilled transaction form fields. Everything runs on-device: OCR uses `expo-mlkit-ocr`, and parsing is pure TypeScript in `src/utils/receipt-parser.ts`.

## Modules

| Module | Role |
| --- | --- |
| `src/utils/receipt-ocr.ts` | Checks OCR availability and reads text from an image |
| `src/utils/ocr-layout.ts` | Rebuilds visual rows from OCR bounding boxes |
| `src/utils/receipt-parser.ts` | Parses amount, date, kind, provider, merchant, category, and warnings |
| `src/utils/receipt-scan.ts` | Orchestrates gallery picking, permission handling, OCR, and parsing |
| `src/utils/share-intent-log.ts` | Debug logging gated by `EXPO_PUBLIC_DEBUG_RECEIPT_SCAN=1` |
| `src/app/shared-receipt.tsx` | Landing screen for shared images |

## Entry points

### Gallery scan from a form

`AddExpenseScreen` and `AddIncomeScreen` have a camera button in the header. It calls `scanReceiptFromGallery(kind)`, which:

1. Checks OCR availability.
2. Requests media library permission (`permissionRequired` / `permissionBlocked` error keys when denied).
3. Launches `ImagePicker` for images at quality 0.9.
4. Runs `readReceiptText(uri)` and `parseReceiptText(text, { kind })`.
5. Returns `success` with the parsed receipt, `canceled`, `unavailable` (`web` or `unsupported-device`), or `error` with an i18n message key.

On success the form fills amount (`formatCentsForEditing`), date (`occurredOn`), description, matching category (`suggestedCategoryName` matched case-insensitively among the form's kind), and provider (`bank`). It sets `scanned` to trigger the highlight animation and shows the first warning as a notice.

### Shared receipts

Images can be shared into the app from another app:

- **Android**: the `ShareIntentProvider` polls the native module (`useShareIntentContext`) and `ShareIntentRedirect` in `src/app/_layout.tsx` routes to `/shared-receipt` once the navigator has state.
- **iOS deeplinks**: `src/app/+native-intent.ts` routes paths containing `dataUrl=<share extension key>` to `/shared-receipt`. The `expo-share-intent` plugin in `app.json` currently has `disableIOS: true` and an Android intent filter for `image/*`.

`shared-receipt.tsx` always shows: it previews the shared image, parses it on that screen behind a loading indicator (`scan.readingReceipt`), then previews the extracted fields (amount, date, description, provider) with an account selector (defaulting to the last used account) and asks "Add as:" income or expense. Parsing runs once per image path — the parser detects the kind when none is supplied. On tap, the cached OCR text (`receipt.rawText`) is re-parsed synchronously with the chosen kind (so the category suggestion matches) without re-scanning, and the transaction is inserted directly via `buildTransactionPayload` + `insertTransaction` (account from the selector, category resolved by suggested name within the kind, date from the scan or today) — no form screen. Amount/account validation mirrors the forms and surfaces inline (`errors.amountRequired` / `errors.accountRequired` / `errors.saveIncome|saveExpense`). On success `resetShareIntent()` is called and the route is replaced with home. There is no auto-add setting; the user always confirms the kind on this screen. The "Edit receipt details" button pushes a kind-neutral edit form (`/edit-receipt`, a `TransactionForm` in `receiptEdit` mode: no category selector, no scan button, no insert on save) over this screen with the current fields. Saving dismisses back here with the edited amount/date/description/provider/account as route params (`editedAmountCents`, `editedOccurredOn`, `editedDescription`, `editedProvider`, `editedAccountId`, plus a `receiptEditNonce` so repeat edits apply exactly once), which are merged into the preview state; quick-add then inserts those edited fields, re-parsing the OCR only to resolve the category suggestion for the tapped kind. Cancelling pops back with no changes. The share intent stays pending while editing, so `ShareIntentRedirect` exempts `/edit-receipt`.

## OCR and layout ingestion

`getReceiptOcrAvailability()` returns `{ supported: false, reason }` on web or unsupported devices; otherwise `readReceiptText(uri)` calls `recognizeText(uri)` from `expo-mlkit-ocr`.

OCR engines often emit lines column-first (all labels, then all amounts). `buildReadingOrderText(lines)`:

- keeps lines with usable bounding boxes
- sorts by vertical center, then x
- groups lines whose vertical overlap is at least 50% of the smaller line height into rows
- sorts each row left-to-right and joins with spaces
- returns `null` when geometry is unavailable, in which case the OCR `result.text` fallback is used

Failures are wrapped in `ReceiptOcrError` with stable codes: `invalid-uri`, `image-load-failed`, `recognition-failed`, `empty-text`. `receiptOcrErrorKey` maps these to i18n keys under `receipt.errors`.

## Parser (`parseReceiptText`)

Signature: `parseReceiptText(text, { kind?, today? }) -> ParsedReceipt`.

Output fields:

- `kind`: `'expense' | 'income'` — explicit `options.kind` wins; otherwise scoring income signals (salary, transfer masuk, refund, etc.) vs expense signals (struk, kasir, subtotal, QRIS, etc.)
- `amountCents`: integer cents or `null`
- `amountConfidence`: `'high' | 'low'`
- `occurredOn`: local `YYYY-MM-DD` or `null`
- `dateConfidence`: `'high' | 'low'`
- `merchant`: cleaned merchant/recipient name or `null`
- `description`: currently equal to `merchant` (no wallet-brand prefix)
- `provider`: `'ShopeePay' | 'GoPay' | 'Wondr' | 'SeaBank' | null`
- `suggestedCategoryName`: one of the seeded category names or `null`
- `warnings`: i18n keys the form displays as a notice
- `rawText`: original OCR text

### Amount extraction

Candidate tokens are scored by line keywords and context:

- Strong total keywords (`grand total`, `total bayar`, `jumlah pembayaran`, `amount due`, `nilai transfer`, ...) score 120; weak keywords (`total`, `jumlah`, `amount`, `nominal`) score 100; negative keywords (subtotal, tax, discount, change, cash/debit/card, item) subtract 70.
- Non-amount contexts (NPWP, phone, card, invoice/account numbers, references), item lines, marketing lines (cashback, voucher, promo, saldo), and address lines are excluded from the largest-amount fallback. Promotional context is checked on neighbouring lines too.
- Rupiah detection (`Rp` glued to digits like `Rp14.000`) changes separator handling: a short trailing group (`14.0`, `14.00`) or a long zero group (`14.0000`) is read as thousands, never a decimal.
- Time-like values (e.g. `08.30`) are rejected unless the line has a total keyword.
- If the amount is on the line after the keyword, that next line is inspected.
- Priority: best keyword candidate -> prominent amount found within three lines below a wallet logo line (GoPay/ShopeePay/etc.) -> largest plausible fallback candidate. Missing or inferred amounts add `receipt.warnings.amountMissing` / `amountInferred`.

`parseAmountToken(token, { rupiah })` handles both Indonesian and English grouping conventions (`45.500`, `1.234.567,89`, `12,50`, `12.50`). Amounts with more than 12 digits or over 1,000,000,000,000 cents are rejected.

### Date extraction

Scans numeric dates (`YYYY-MM-DD`, `DD/MM/YYYY`, etc.) and month-name dates in both languages (`januari`, `agustus`, `oktober`, `desember`, ...). Ambiguous numeric dates default to day-first. A line with a time, an early line (first six), and a likely modern year score higher. Dates in the future beyond tomorrow are rejected. Missing/ambiguous dates add `receipt.warnings.dateMissing` / `dateAmbiguous`.

### Provider, merchant, and category

- `detectProvider(text)` finds the earliest surviving mention of `SHOPEEPAY`, `GOPAY`, `WONDR`, or `SEABANK`, excluding lines labeled as acquirer/funding source (`acquirer`, `sumber dana`, `funding source`). The receipt header's issuer wins.
- Recipient extraction checks provider-relevant labels (`Penerima`, `Merchant Name`, `Transfer To`, and `Ke` only for SeaBank), same-line value or next-line value, strips a stray OCR letter before `QRIS`, and preserves original case. A labelled recipient is authoritative over the generic merchant scan.
- When the receipt names no acquirer (`acquirer`/`akuirer` absent from the text), the description becomes `Transfer to {name}` with a provider-specific recipient: SeaBank takes the text after its `Ke` label, ShopeePay the line before its `Transfer To` label, Wondr the text after `Penerima`, and GoPay the text after `Ditransfer ke`. Naming an acquirer, an unknown provider, or a missing keyword keeps the plain merchant/recipient as the description; the `merchant` field itself is unchanged.
- The generic merchant scan picks the first business-like line in the first 10 lines, skipping wallet brand logos, money/date/number-heavy lines, and boilerplate lines (struk, kasir, thank you, address, payment terms, etc.). Names are passed through `cleanMerchantName` (strips QRIS/address tokens; title-cases unless preserving case).
- Expense category suggestion rules map merchant keywords to seeded names (`Housing`, `Utilities`, `Groceries`, `Dining Out`, `Transportation`, `Healthcare`, `Entertainment`, `Shopping`, `Savings`). Income rules map to `salary`, `commission/gig`, `passive income`, `investment return`. The highest keyword-count match wins.

### Identity helper (`parseReceipt`)

`parseReceipt(lines: string[])` returns provider, merchant, transaction type, and QRIS category:

- Transaction type: scores `QRIS_PAYMENT` signals (merchant pan, QRIS RRN, terminal/merchant id, `TIPE` + `QRIS`, `PEMBAYARAN QRIS`) against `TRANSFER` signals (`TRANSFER TO/FROM/AMOUNT`, bank account patterns without a merchant PAN). Ties resolve to `UNKNOWN`.
- Category: transfers map to `Transfer (P2P)`; QRIS payments use merchant rules (`Food & Drink`, `Groceries`, `Health`, `Transport`); otherwise `Uncategorized`.

## Warnings and debug

Warning keys returned by the parser (mapped to `receipt.warnings.*`):

- `amountMissing`, `amountInferred`
- `dateMissing`, `dateAmbiguous`
- `merchantMissing`

Set `EXPO_PUBLIC_DEBUG_RECEIPT_SCAN=1` (for example in `.env.local`) to log:

- raw OCR text and parsed receipt in `receipt-scan.ts`
- parser description details in `receipt-parser.ts`
- share-intent lifecycle metadata in `share-intent-log.ts` and `+native-intent.ts`
- `ShareIntentProvider` debug output

Share-intent logs never include raw file contents or base64 data. The flag is read from `process.env.EXPO_PUBLIC_DEBUG_RECEIPT_SCAN` at bundle time.
