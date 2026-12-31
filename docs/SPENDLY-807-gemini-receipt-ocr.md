# SPENDLY-807: Gemini receipt OCR

Part of [SPENDLY-804](SPENDLY-804-upi-share-import.md). Reads a transaction out of a shared screenshot without ever putting the Gemini key on the device.

## How it works

```
share-receiver (image file in cache)
  → services/upiReceiptOcrService.ts
      downscale to ≤1600 px JPEG, base64, Firebase ID token
  → POST {origin}/.netlify/functions/upi-receipt-ocr   (Netlify, and the Cloudflare backup Worker)
      verify token (firebase-admin/auth) → Gemini generateContent (gemini-3.5-flash-lite, key from GEMINI_API_KEY)
      → validate JSON → { result }
  → ocrResultToImportedTransaction → the same ImportedTransaction shape the text parser produces
```

Text shares never come here: `shared/utils/upiImport` parses them on-device (SPENDLY-806).

## Server: `netlify/functions/upi-receipt-ocr.ts`
- Copies `nutrition-ai` (SPENDLY-24): POST only, CORS, `Authorization: Bearer <Firebase ID token>` verified with `firebase-admin/auth`, `GEMINI_API_KEY` read from the function's environment, Gemini v1 `generateContent` with the key in the `x-goog-api-key` header (never the URL).
- Body: `{ image: <strict base64>, mimeType: image/jpeg | image/png | image/webp }`. Base64 is capped at 3 MB of raw bytes (Netlify's 6 MB payload limit with encoding overhead). 400 for a bad body or type, 413 when too large.
- Prompt (`shared/utils/upiReceiptOcr.ts` → `buildUpiReceiptOcrPrompt`): the extraction instruction from the feature spec, asking for JSON only, `null` for anything not visible, a failed or pending transaction never reported as completed, promotional amounts and balances excluded, day-first dates, and a confidence score. `generationConfig.responseMimeType` is `application/json`, temperature 0.
- Response validation (`parseUpiReceiptOcrResponse` / `validateUpiReceiptOcrRaw`): tolerates markdown fences and prose around the object; every field is cleaned or nulled (amount > 0 and bounded, calendar-valid date, 24h time, VPA never an email, reference stripped of labels and separators, status failed > pending > success, confidence clamped to 0..1). A VPA returned as the merchant moves to `upiId`. A result with nothing usable is 422.
- Error codes the client maps: 401 auth, 400/413 input, 429 Gemini rate limit, 502 unreachable / upstream / bad JSON, 422 unreadable, 500 key not configured.
- Logs nothing about the receipt: no amounts, names, ids or image bytes.
- Injectable ports (`createUpiReceiptOcrHandler`) so the tests run without firebase-admin or Gemini.

## Client: `services/upiReceiptOcrService.ts`
- `extractTransactionFromImage(file)`: rejects non-images; re-encodes with `expo-image-manipulator` to a JPEG ≤ 1600 px on the longest edge, lowering quality (0.8 → 0.65 → 0.5) until it fits the cap; sends it with the ID token through `fetchWithTimeout` (45 s).
- Throws `UpiReceiptOcrError` with a `kind` (`unsupported`, `too_large`, `offline`, `timeout`, `auth`, `rate_limited`, `unreadable`, `server`) and `retryable` for the review screen's Retry button. Offline is detected through `lib/errors` classification; no network listener is needed in the service.
- Re-validates the server's result before use, and adds `low_confidence` to `warnings` when the model's confidence is under 0.6.

## Deployment
- `scripts/bundle-netlify-fns.js` lists the function (the bundled-functions guard test enforces it); `.github/workflows/web-deploy.yml` load-checks it; `cloudflare/functions.ts` serves it on the backup (it needs no Firestore Admin, which `cloudflare/functions.test.ts` enforces).
- Secrets: `GEMINI_API_KEY` and `FIREBASE_SERVICE_ACCOUNT` already exist for `nutrition-ai` on Netlify and as Cloudflare Pages secrets (`web-deploy-cloudflare-backup.yml`). **No new secret.**
- The function goes live with the next web deploy (owner-triggered; see `docs/PROJECT_CONTEXT.md` on Netlify credits). Until then the app gets a 404 from the share host and shows the generic "couldn't reach receipt scanning" message with Retry.
- The Spendly Test build (SPENDLY-175) only reaches the emulator (`assertNetworkAllowed`), so OCR cannot be exercised there; text import can.

## Files
- New: `shared/utils/upiReceiptOcr.ts` (+ test), `netlify/functions/upi-receipt-ocr.ts` (+ test), `services/upiReceiptOcrService.ts`, this doc.
- Changed: `shared/utils/upiImport/types.ts` (`low_confidence` warning), `scripts/bundle-netlify-fns.js`, `cloudflare/functions.ts`, `.github/workflows/web-deploy.yml`, the epic tracker.

## Tests
- `npx vitest run shared/utils/upiReceiptOcr.test.ts netlify/functions/upi-receipt-ocr.test.ts cloudflare scripts/netlifyFunctionsBundled.test.ts shared/utils/upiImport` → 10 files, 138 tests. The function tests cover preflight, method, auth before any Gemini call, body/type/base64/size validation, missing key, the exact Gemini request (inline image, prompt, header key, JSON mode), a good result, unreachable / 429 / 500 / non-JSON / empty mappings, a failed receipt passing through with its status, and no echo of the image or key in errors.
- `npm run typecheck:shared`, `npx tsc -p tsconfig.json --noEmit`.
- Not run: a live Gemini call. The first real screenshot goes through after the web deploy; `docs/UPI_SHARE_IMPORT.md` (SPENDLY-809) carries the manual test.
