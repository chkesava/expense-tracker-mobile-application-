# SPENDLY-809: Review Transaction screen, ExpenseForm prefill, save, offline pending import, docs

Part of [SPENDLY-804](SPENDLY-804-upi-share-import.md). The last story: the screen the share lands on, the two save paths, the offline safety net and the feature documentation ([docs/UPI_SHARE_IMPORT.md](UPI_SHARE_IMPORT.md)).

## Screen `app/(app)/transactions/import.tsx`
- Loads the share from memory (`lib/pendingShareImport`) or from the AsyncStorage copy, then picks the source with `pickImportSource`: receipt-like text first, else the first image, else PDF (not supported), else nothing.
- Text → `extractUpiTransaction` synchronously. Image → `extractTransactionFromImage` with a loading state, an error state (offline / timeout / rate limit / unreadable, Retry when retryable) and a Discard.
- Shows the hero (amount, merchant, category or income source, why it was suggested), amount chips when ambiguous, a Paid/Received segmented control when the direction is unknown, the detail rows (date and time, UPI, source app, UPI id, transaction id, app reference, paid-by, account, remark, read from), and a "Check these details" card for every warning.
- Banners: failed (Save disabled), pending, already saved (hard duplicate: Open existing, or a confirmed Save anyway), possible duplicate (soft), duplicate check unavailable (Firestore unreachable).
- **Save Expense / Save Income**: `buildImportExpenseInput` / `buildImportIncomeInput` (`shared/utils/upiImport/review.ts`) → `createExpense` / `createIncome` with the provenance; past-month lock honoured; on success the pending share, its AsyncStorage copy and the cached files are cleared and the new transaction opens.
- **Edit Details**: the normal `ExpenseForm` in a modal, pre-filled through the new `initialValues` prop (type, amount, date, time, category, source, account, note, provenance). Its own Save writes the same way.
- Account: `matchAccountFromHint` matches "Paid by HDFC Bank ****1234" to an account by last four digits (bank name breaks ties), else the form's default account.

## `ExpenseForm` prefill
`initialValues?: ExpenseFormInitialValues` (create mode only, must be a stable object). The reset effect applies it over the defaults; `time` and `provenance` ride into the create payload. Editing is untouched; a form without `initialValues` behaves exactly as before.

## Offline pending import
`lib/pendingShareImportStorage.ts` keeps the last shared payload in AsyncStorage for 24 hours (the files already live in the app cache). It is written when a share arrives, read by the review screen when memory is empty, restored once by the handler on a cold start without a new share, and cleared on Save or Discard. Leaving with Back keeps it, so it comes back on the next cold start.

## Files
- New: `app/(app)/transactions/import.tsx` (rewritten from the 805 placeholder), `shared/utils/upiImport/review.ts` (+ test), `lib/pendingShareImportStorage.ts`, `docs/UPI_SHARE_IMPORT.md`, this doc.
- Changed: `components/ExpenseForm.tsx` (`initialValues`), `hooks/useShareImportHandler.ts` (persist and restore), the epic tracker.

## Tests and checks
- `npx vitest run shared/utils/upiImport lib/pendingShareImport.test.ts lib/shareImportRoute.test.ts lib/shareIntentFilters.test.ts` (review helpers: source pick, account hint, note, exact create payloads).
- `npm run typecheck:shared`, `npx tsc -p tsconfig.json --noEmit`, `npm test`.
- Manual: the 12 scenarios in `docs/UPI_SHARE_IMPORT.md` §8. The screen itself is reviewed by the owner on a device (Spendly Test for text, a release build for OCR); no screenshots taken here.
