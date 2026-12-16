# Perduitan documentation

Perduitan is a personal finance tracker built with Expo SDK 58 (React Native) and Expo Router. Everything is stored offline on the device in SQLite: accounts, categories, and signed transactions. Receipt photos can be scanned on-device with ML Kit OCR and shared into the app from other apps.

## Guides

- [Architecture](./architecture.md) — app structure, routes, state, theming, and i18n
- [Database](./database.md) — SQLite schema, migrations, soft deletes, and query modules
- [Receipt scanning](./receipt-scanning.md) — OCR pipeline, parser heuristics, and shared receipts
- [Development](./development.md) — setup, commands, testing, environment variables, and release workflows
