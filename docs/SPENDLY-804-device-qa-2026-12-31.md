# SPENDLY-804 device QA, 2026-12-31

Spendly Test (SPENDLY-175) on the owner's OnePlus CPH2661, Android 16, against the Firebase emulator, with the OCR function served from the laptop (`npm run ocr:dev`). Builds 1–5 of the epic branch; findings fixed in place on the 809 branch. Ranks: P0 blocks the feature, P1 wrong result, P2 rough edge, P3 note.

| # | Rank | Finding | Cause | Fix / state |
|---|---|---|---|---|
| QA-1 | P2 | Screenshot share in the test build ended in "Receipt scanning is not configured in this build" **with a Retry button** | the test build strips `EXPO_PUBLIC_SHARE_URL`; the error was typed as retryable | `unavailable` error kind, no Retry; and the test build now points at the local OCR dev server (`scripts/ocr-dev-server.js`, `npm run ocr:dev`, port 8787 in `device:reverse`) |
| QA-2 | — | Cold start (app force-stopped, share text) opened straight onto Review Transaction with every field | works as designed | pass |
| QA-3 | — | Reopening from the launcher after a share did not import it again | consumed-intent marker | pass |
| QA-4 | P3 | An ADB-simulated image share via `content://media` landed on the Money screen | the shell cannot grant a URI permission, so the native copy failed and the share was dropped; a real Sharesheet grants it | simulation artefact; verified with a readable `file://` URI |
| QA-5 | **P0** | Every screenshot OCR failed: Gemini answered `404 NOT_FOUND` | Google retired `gemini-2.5-flash` for new keys ("no longer available to new users") | OCR model → `gemini-3.5-flash-lite` (recommended by Google; read the sample receipt correctly in ~4 s vs 12.5 s for `gemini-3.5-flash`); the function now logs Gemini's status code only. **Owner note:** `nutrition-ai` still uses `gemini-2.5-flash` and is probably failing in production for this key — separate ticket |
| QA-6 | **P0** | Real PhonePe share showed "Amount? / Unknown recipient" although the receipt said ₹2,000 | PhonePe shares the receipt as an **image plus a caption** ("Paid using PhonePe UPI. Explore the app now: https://phon.pe/download"); the caption mentions UPI, was taken as the receipt text, and the image was ignored | `pickImportSource` yields to the image when the text carries no amount |
| QA-7 | **P1** | The expense was pre-filled with HDFC Savings although the receipt said "Debited from slice XXXX5365" | the account was the form default; OCR did not read the payer line | OCR returns `paid_from`; `shared/utils/upiImport/accountMatch.ts` scores accounts by last four digits, fuzzy bank name (prefix / one typo) and product (savings vs credit card); a clear win pre-selects, otherwise the **Paid from** card asks with the candidates first ("Other account…" for the rest) and Save waits; the choice is remembered per source on the device (`lib/upiAccountHintMemory.ts`); a same-bank account stays first even when the digits differ |
| QA-8 | P3 | Source line read "UPI app" for apps the owner uses | no signatures | slice, super.money, POP and Navi recognised |
| — | P3 | Two `FATAL EXCEPTION` lines in logcat during the session | HDFC PayZapp's own process (`com.hdfc.payzapp`), not Spendly | none |

## Verified on device
- Cold-start and warm-start text share (Google Pay format, via ADB), relaunch without re-import.
- Cold-start screenshot share, end to end through the local OCR server: ₹320, Zomato, Food & Groceries · Food Delivery, date and time, PhonePe, UTR as the transaction id, "Paid by: HDFC Bank ****1234", Paid from card asking (demo HDFC Savings is stored with other digits).
- Real PhonePe share received as image + caption (owner's screenshot), fixed as QA-6; the re-share after the fix was not completed before the session ended.

## Not yet verified on device (owner to run after the web deploy)
Scenarios 1–3 with real Google Pay / PhonePe / Paytm text, 5, 7 (save then re-share), 10 (offline then retry), 11, 12, and the slice / super.money / CRED / POP / Navi receipts. See `docs/UPI_SHARE_IMPORT.md` §8.
