# Development

## Environment

- Node.js and npm (the repo uses `package-lock.json`)
- Expo SDK 58 tooling. Expo has breaking changes every release, so check the matching docs at `https://docs.expo.dev/versions/v58.0.0/` and `https://docs.expo.dev/llms.txt` before using APIs from memory (see `AGENTS.md`).

## Commands

```bash
npm install                  # install dependencies
npx expo install <package>   # add a dependency with SDK-compatible versions
npx expo start               # start Metro
npm run android              # run locally on Android (expo run:android)
npm run ios                  # run locally on iOS (expo run:ios)
npm run web                  # run on web (expo start --web)
npm run lint                 # expo lint
npm test                     # jest
npx tsc --noEmit             # typecheck
npx expo-doctor              # diagnose dependency/config issues
npx expo install --fix       # align package versions with the SDK
```

Run lint and typecheck before declaring any task done.

## Environment variables

| Variable | Effect |
| --- | --- |
| `EXPO_PUBLIC_DEBUG_RECEIPT_SCAN=1` | Enables debug logs for the receipt parser, scan pipeline, share-intent routing, and `ShareIntentProvider`. Keep unset in normal runs. |

Put local values in `.env.local` (gitignored via `.env*.local`). `EXPO_PUBLIC_*` values are inlined at bundle time.

## Native builds and platforms

Native interfaces are provided by several modules (`expo-sqlite`, `expo-mlkit-ocr`, `expo-share-intent`, `expo-image-picker`). A development build is required to test receipt OCR and share intents; use `npx expo run:android` / `npx expo run:ios` or the `development` EAS profile. Expo Go only includes bundled modules and will miss third-party native modules.

`ios/` and `android/` are generated (Continuous Native Generation) and gitignored. Never edit them by hand; configure native behavior through `app.json` and config plugins. Current native config:

- `app.json` plugins enable `expo-router`, `expo-sqlite`, `expo-image-picker` (photo permission copy), `expo-mlkit-ocr` (`iosEngine: "auto"`), `expo-build-properties` (iOS deployment target 16.4, static frameworks; Android arm64-v8a only, minify/shrink/resource crunching, extra ML Kit ProGuard keep rules), `expo-localization` (`en`, `id`), `expo-share-intent` (`disableIOS: true`, Android `image/*` intent filter), and the local `with-no-splash` plugin.
- `plugins/with-no-splash.js` removes the native splash screen on Android: points `MainActivity` at `AppTheme`, drops the splash style, writes a transparent Android 12+ splash icon, removes splash logo drawables, and replaces the launcher background with a plain color.
- `experiments.typedRoutes` and `experiments.reactCompiler` are enabled; `scheme` is `perduitanmobile`.
- On web, `expo-sqlite` uses a WebAssembly build. `metro.config.js` adds `wasm` to asset extensions and sets the cross-origin isolation headers (`Cross-Origin-Embedder-Policy: credentialless`, `Cross-Origin-Opener-Policy: same-origin`) required by `wa-sqlite`'s `SharedArrayBuffer`; the same headers are mirrored in `app.json` router settings. Receipt OCR reports `unavailable` (`web`) and shared receipts are not available on web.

## Testing

Jest is configured in `package.json` with the `jest-expo` preset, matching `**/*.test.ts` and `**/*.test.tsx`, and mapping `@/` to `src/`. Tests are pure unit tests without a database or device:

- `src/utils/format.test.ts` - locale-aware currency/compact formatting
- `src/utils/transactions.test.ts` - date and amount parsing helpers
- `src/utils/ocr-layout.test.ts` - reading-order reconstruction from OCR boxes
- `src/utils/receipt-parser.test.ts` - amount/date/merchant/provider/category heuristics (the largest test suite)

Run with `npm test` (or `npx jest <pattern>` for a subset).

## Build and release workflows

EAS profiles in `eas.json`:

| Profile | Config |
| --- | --- |
| `development` | `developmentClient: true`, internal distribution |
| `preview` | Internal distribution, Android APK |
| `production` | Default production build |

Use `npx eas-cli@latest <command>`. The repo has no Bun lockfile, so use `npx`.

### CI: auto version bump

`.github/workflows/auto-bump.yml` runs on every push to `main`:

- Skips commits whose subject contains `[skip ci]`.
- If the latest commit subject contains `feat`, bumps `minor`; if it contains `fix`, bumps `patch`; otherwise does nothing.
- Runs `npm version <bump> --no-git-tag-version`, copies the version into `app.json` (`expo.version`), commits `chore: bump to vX.Y.Z [skip ci]`, tags `vX.Y.Z`, and pushes both commit and tag.

### CI: Android APK release

`.github/workflows/release-apk.yml` runs on `v*` tags (including those created by auto-bump) or manually via `workflow_dispatch`:

1. Checks out, sets up Node 24, and configures EAS CLI with `EXPO_TOKEN`.
2. Runs `npm ci`.
3. Builds the Android `preview` profile with EAS (`--wait --non-interactive`).
4. Downloads the latest Android build artifact to `perduitan.apk`.
5. Creates a GitHub release with the APK attached and generated release notes.

## Code conventions

- Follow the patterns already in the repo: Expo Router routes in `src/app/`, non-route code outside `src/app/`, form components in `src/components/form/`, pure logic in `src/utils/` with colocated tests.
- No comments unless requested; match existing naming and formatting.
- Prefer inline editing within existing manage screens over separate routes (for example categories are edited inline in `manage-categories.tsx`).
- Keep feedback and highlight animations brief and smooth rather than abrupt.
- Debug output must be gated behind `EXPO_PUBLIC_DEBUG_RECEIPT_SCAN=1`.
- Receipt-derived descriptions use the merchant only; the parser sets `description = merchant`.
- For select/dropdown UI, use an inline dropdown or bottom panel directly below the field; do not introduce bottom-sheet modal pickers.
