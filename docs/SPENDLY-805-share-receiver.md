# SPENDLY-805: Android share receiver

Part of [SPENDLY-804](SPENDLY-804-upi-share-import.md). Registers Spendly in the Android Sharesheet and hands shared content to React Native exactly once, on a cold start and while the app is running.

## What was built

### Native module `modules/share-receiver` (Kotlin, Expo Modules API)
- Handles `ACTION_SEND` and `ACTION_SEND_MULTIPLE`.
- Reads `EXTRA_TEXT`, `EXTRA_HTML_TEXT`, `EXTRA_SUBJECT` and `EXTRA_STREAM`. Every stream is copied into `cacheDir/spendly_shared/` at receipt time, because the sender's URI grant lasts only as long as the intent. Only `image/*` and `application/pdf` streams are kept, at most 5, each at most 25 MB; text is capped at 20,000 characters.
- Lifecycle: `OnCreate` and `getInitialShare()` read the activity's launch intent (cold start); `OnNewIntent` emits `onShare` (warm start, `launchMode="singleTask"`); `OnActivityEntersForeground` covers an activity recreated while the process stayed alive.
- Exactly once: a consumed intent gets the extra `expo.modules.sharereceiver.CONSUMED`. Extras are parceled with the task, so reopening from recents or a process restart never re-delivers the receipt.
- `hasPendingShare()` is synchronous and cheap (checks the action and the marker), so route restoration can yield to the share before the async copy finishes.
- Returns `null` for an empty or unsupported share; the app then shows "Nothing to import".
- JS API (`modules/share-receiver/index.ts`): `isShareReceiverAvailable`, `hasPendingShareSync`, `getInitialShare`, `addShareListener`, `clearSharedFiles`. The web file and the absent iOS module make every call a no-op there.

### Config plugin `plugins/withShareIntentFilters.js`
- Adds two intent filters to `.MainActivity`: `SEND` for `text/plain`, `text/html`, `image/*`, `application/pdf`; `SEND_MULTIPLE` for `image/*`, `application/pdf`. Idempotent across prebuilds. No permission.
- Registered in `products/expense.json` → `extraPlugins` only. Nutrition, Ganesh Seva and the combined `app.json` build never list Spendly in the Sharesheet. The Spendly Test build (SPENDLY-175) inherits it because `applyLocalTestBuild` extends the product config.

### App side
- `lib/pendingShareImport.ts`: one-shot pending store (mirrors `lib/pendingAppShortcut.ts`) plus an in-memory payload map keyed by share id, so the receipt text never travels in a URL.
- `lib/shareImportRoute.ts`: `shouldHandleShareImports(product, platform)` (Android, Expense or combined build) and `shareImportHref(id)` → `/transactions/import?shareId=<id>`.
- `hooks/useShareImportHandler.ts`: mounted in `app/(app)/_layout.tsx` next to `useAppShortcutHandler`. Captures the cold-start share synchronously, listens for warm shares, and pushes the review route once the user is signed in and the privacy lock is down.
- `hooks/useNavigationStateRestoration.ts`: a pending share counts like a shortcut, so the saved route cannot override the review screen.
- `shared/config/routeRestoration.ts`: `/transactions/import` is transient (never restored after a restart).
- `app/(app)/transactions/import.tsx`: first version of the Review Transaction screen. Shows the shared text and files, the "Nothing to import" empty state, and forgets the payload when it unmounts. SPENDLY-806..809 add parsing, suggestions, duplicate checks and saving. Nothing is saved in this story.
- `app/(app)/_layout.tsx`: `Stack.Screen name="transactions/import"`.

## Files
- New: `modules/share-receiver/**`, `plugins/withShareIntentFilters.js`, `lib/pendingShareImport.ts` (+ test), `lib/shareImportRoute.ts` (+ test), `lib/shareIntentFilters.test.ts`, `hooks/useShareImportHandler.ts`, `app/(app)/transactions/import.tsx`, this doc, the epic tracker.
- Changed: `products/expense.json`, `app/(app)/_layout.tsx`, `hooks/useNavigationStateRestoration.ts`, `shared/config/routeRestoration.ts`.

## Tests and checks
Recorded in the story's Jira comment and the final report: `npx vitest run lib/pendingShareImport.test.ts lib/shareImportRoute.test.ts lib/shareIntentFilters.test.ts shared/config`, `npm test`, `npm run typecheck:shared`, `npx tsc -p tsconfig.json --noEmit`, and an Android prebuild + Gradle assemble of the Expense product to compile the Kotlin.

## Device test plan (Spendly Test build, SPENDLY-175)
1. Cold start: force-stop Spendly, share a Google Pay receipt text → Spendly appears in the Sharesheet, opens on Review Transaction with the text.
2. Warm start: with Spendly open on Dashboard, share from PhonePe → Review Transaction opens without a relaunch.
3. Recents: after step 1, swipe the app away and reopen from recents → Dashboard, not a second import.
4. Screenshot: share an image → file listed with its MIME type and size.
5. Unsupported: share a contact card or an empty note → "Nothing to import".
6. Privacy lock on: share, unlock → the review screen opens only after the unlock.

## Known limitations
- Android only. iOS has no share extension (out of scope).
- `text/html` shares are received but only their plain-text part is used downstream.
