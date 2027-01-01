# Share to Spendly: UPI receipt import (Android)

Epic [SPENDLY-804](SPENDLY-804-upi-share-import.md). Share a successful UPI payment from Google Pay, PhonePe, Paytm, BHIM or another UPI app to Spendly, review it, and save it as an expense or income through the normal ledger path. Nothing is saved without a tap.

## 1. Architecture

```
UPI app  ──Sharesheet (ACTION_SEND / ACTION_SEND_MULTIPLE)──▶  MainActivity
                                                                   │  plugins/withShareIntentFilters.js (Expense product only)
                                                                   ▼
                                                   modules/share-receiver (Kotlin, Expo Modules API)
                                                   text / html / subject / streams copied to cacheDir/spendly_shared
                                                   exactly-once marker on the intent
                                                                   │  getInitialShare() (cold) · onShare (warm)
                                                                   ▼
                                       hooks/useShareImportHandler → lib/pendingShareImport (+ AsyncStorage copy)
                                       waits for sign-in and the privacy lock, then routes to
                                                                   ▼
                                           app/(app)/transactions/import.tsx  (Review Transaction)
                     ┌──────────────────────────────┴──────────────────────────────┐
         text: shared/utils/upiImport (on-device)              image: services/upiReceiptOcrService
         adapters + generic UPI patterns                        downscale → POST /.netlify/functions/upi-receipt-ocr
                                                                 (Firebase ID token; Gemini key server-side only)
                     └──────────────────────────────┬──────────────────────────────┘
                                   ImportedTransaction (same shape either way)
                                   suggestForImport (merchant intelligence) · softDuplicates (loaded ledger)
                                   findSavedByUpiReference (Firestore, hard duplicate, R4.3a)
                                                                   ▼
                              createExpense / createIncome (commitMutations → Firestore → read model)
                              with ImportProvenance: importSource, importSourceApp, importMethod, upiReferenceId, upiId
```

Story docs: [805 share receiver](SPENDLY-805-share-receiver.md), [806 text parsers](SPENDLY-806-upi-text-parsers.md), [807 Gemini OCR](SPENDLY-807-gemini-receipt-ocr.md), [808 suggestions and duplicates](SPENDLY-808-import-suggestions-dedup.md), [809 review screen](SPENDLY-809-review-transaction-screen.md).

## 2. Supported content

| Intent | MIME types | Handling |
|---|---|---|
| `ACTION_SEND` | `text/plain`, `text/html` | parsed on-device; the HTML part is received but only the plain text is used |
| `ACTION_SEND`, `ACTION_SEND_MULTIPLE` | `image/*` | the first image is sent to the OCR function (JPEG/PNG/WebP after re-encoding) |
| `ACTION_SEND`, `ACTION_SEND_MULTIPLE` | `application/pdf` | received, shown as "not supported yet" |

Limits: at most 5 files, 25 MB each, text capped at 20,000 characters (native); OCR payload re-encoded to ≤1600 px JPEG and ≤3 MB. No permission is requested; the Sharesheet grants a temporary read on the shared URIs, which the module copies immediately.

Only the Expense product (and the combined build) registers the intent filters. Nutrition and Ganesh Seva never appear in the Sharesheet. iOS has no share extension.

## 3. Text parsing (`shared/utils/upiImport`)

- `extractUpiTransaction(text)` → `ImportedTransaction`: amount, direction (`expense` | `income` | `unknown`), merchant, UPI id, reference id, app id, date, time, payment app, status (`success` | `failed` | `pending` | `unknown`), payer account hint, remark, amount candidates, confidence, warnings.
- Detection order: app signature → that app's adapter for its anchors → the generic UPI pass for everything else.
- Never invents: missing fields are `null` and listed in `warnings`. Failed and pending are never success. Balances, cashback, coupons and offers are excluded from the amount; several equal candidates are flagged and offered as chips.
- `canSaveImportedTransaction`: amount, known direction, status not failed.

## 4. Screenshot OCR (`netlify/functions/upi-receipt-ocr.ts`)

- Gemini `gemini-3.5-flash-lite` through Google's v1 `generateContent`, JSON mode, temperature 0, with the extraction prompt from the feature spec (`shared/utils/upiReceiptOcr.ts`).
- The caller sends `{ image: base64, mimeType }` with a Firebase ID token. The function verifies the token, validates the input (type, strict base64, size), calls Gemini with the key from `GEMINI_API_KEY`, validates the reply field by field, and returns `{ result }`. 422 when nothing usable, 429 when Gemini rate-limits, 502 when unreachable or malformed, 500 when not configured.
- No receipt data is logged on the server; the client logs only error categories.
- Text shares never call Gemini.

## 5. Secure key configuration

| Where | Variable | Set by |
|---|---|---|
| Netlify site `spendly-share` | `GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT` | already set for `nutrition-ai` |
| Cloudflare Pages backup | same, as Pages secrets | `.github/workflows/web-deploy-cloudflare-backup.yml` |
| The app / APK / repo | nothing | `EXPO_PUBLIC_GEMINI_API_KEY` is stripped from `.env` by the release workflows |

No new secret is needed for this feature.

## 6. Deployment steps

1. Merge the epic to `main`.
2. **Web deploy** (owner-triggered, Netlify credits): bundles and load-checks `upi-receipt-ocr`, deploys to Netlify; the Cloudflare backup workflow deploys the Worker copy. SPENDLY-810: the app calls the share host first and falls back once to the backup (`EXPO_PUBLIC_FUNCTIONS_BACKUP_URL`, default `https://spendly-web-backup.pages.dev`) when the host is unreachable, times out, answers 404 or 5xx; so either deploy alone keeps screenshot OCR working. Text imports never need a server.
3. **Expense release**: `release-expense.yml` runs `expo prebuild` with `EXPO_PUBLIC_PRODUCT=expense`, which adds the Sharesheet filters and compiles `modules/share-receiver`. The APK update mechanism is unchanged.
4. No Firestore rules deploy, no index deploy, no Supabase migration: `expenses` / `incomes` rules validate amount and date only, the duplicate query is a single-field equality, and the provenance fields stay in the read model's `doc` jsonb.

## 7. Review Transaction screen

Route `/transactions/import?shareId=<id>` (payload in memory and in AsyncStorage for 24 h, never in the URL). Shows amount, merchant, suggested category, date and time, payment method, source app, UPI id, reference, payer account, remark and how it was read. Banners: failed, pending, already saved (hard duplicate, with "Open existing" and a confirmed "Save anyway"), possible duplicate (soft), duplicate check unavailable (offline). "Edit Details" opens the normal `ExpenseForm` pre-filled (new `initialValues` prop); "Save Expense" / "Save Income" writes through `createExpense` / `createIncome`. Past-month lock applies as in the form.

## 8. Testing

Automated: `npm test` covers the parsers, the OCR contract and function (with injected Gemini), suggestions, duplicates, provenance, the route and the plugin output. Manual, on the Spendly Test build unless noted (OCR needs the real host, so scenarios 4, 5 and 10 run on a release build after the web deploy):

| # | Scenario | Expected |
|---|---|---|
| 1 | Share Google Pay receipt text | review screen with amount, merchant, reference, date; Swiggy → Food category |
| 2 | Share PhonePe receipt text | same; UTR as reference, T-id as app reference, "Paid by" account matched by last 4 |
| 3 | Share Paytm receipt text | same; UPI Ref No as reference, Order ID as app reference |
| 4 | Share a UPI screenshot | "Reading the screenshot…" then the review screen with `Read from: Screenshot` |
| 5 | Screenshot with several amounts | the payment amount chosen; others offered as chips when ambiguous |
| 6 | Failed receipt | red banner, Save disabled |
| 7 | Same receipt twice | second time: "Already saved" with Open existing; Save needs the confirmed "Save anyway" |
| 8 | Share while Spendly is open | review screen opens without a relaunch |
| 9 | Share while Spendly is closed | app launches onto the review screen (after unlock if a PIN is set) |
| 10 | Screenshot while offline | "You're offline" with Retry; after reconnecting, Retry reads it; after a force-stop the receipt comes back once |
| 11 | Unsupported content (contact, random note) | "Nothing Spendly can read" / "doesn't look like a UPI receipt" with Add manually |
| 12 | Incoming payment | direction Received, "Save Income", source Other Income |

## 8a. Testing screenshot OCR in the Spendly Test build

`npm run ocr:dev` serves the function on the laptop (Auth-emulator tokens, Gemini key from `GEMINI_API_KEY` in `.env`); the test APK points `EXPO_PUBLIC_SHARE_URL` at it and `npm run device:reverse` forwards port 8787. See `docs/LOCAL_TEST_MODE.md`.

## 8b. Account matching

The receipt's payer line ("Debited from slice XXXX5365") is matched against the user's accounts by last four digits, fuzzy bank name and product (savings vs credit card). A clear win pre-selects the account; otherwise the **Paid from** card asks, candidates first, and the answer is remembered per source on the device. Storing the last four digits on an account makes the match exact.

## 9. Known limitations

- **Formats are representative.** The parser fixtures follow the formats these apps have used publicly; they were not yet captured from a device. A format change surfaces as a failing fixture or a missing field on the review screen (never a wrong save without review). Verified on device (2026-12-31, Spendly Test): cold/warm text share, cold screenshot share through the local OCR server, PhonePe image+caption share. Still to verify on a release build: real Google Pay / Paytm text, scenarios 5, 7, 10–12, and slice / super.money / CRED / POP / Navi. See `docs/SPENDLY-804-device-qa-2026-12-31.md`.
- PDF receipts are received but not parsed.
- OCR needs the internet and the deployed function on at least one of the two hosts; the Spendly Test build reaches only the laptop's OCR dev server (emulator-only network, no backup fallback).
- Only the first shared image is read.
- "Edit Details" saves through the form and then returns to the previous screen rather than opening the new transaction.
- No iOS share extension.
