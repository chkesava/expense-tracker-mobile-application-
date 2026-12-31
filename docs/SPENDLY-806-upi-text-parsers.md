# SPENDLY-806: UPI receipt text parsers

Part of [SPENDLY-804](SPENDLY-804-upi-share-import.md). Pure, offline extraction of a transaction from the text a UPI app shares. No React Native imports; everything lives in `shared/utils/upiImport/` with vitest next to it.

## Shape

`extractUpiTransaction(text): ImportedTransaction` (`shared/utils/upiImport/extract.ts`)

| Field | Source | Null when |
|---|---|---|
| `amount` | adapter anchor, else the generic amount pass | no rupee amount in the text |
| `direction` | "paid to" / "received from" and friends | neither money-out nor money-in wording |
| `merchantName` | "to"/"from" lines (inline or label-then-value) | only a VPA or nothing is named |
| `upiId` | first VPA (`local@handle`, dot-free handle, so emails never match) | none |
| `referenceId` | UPI transaction id, UPI ref no, UTR, RRN, transaction id (strongest first) | none |
| `secondaryReferenceId` | Google transaction id, Paytm order id, PhonePe T-id when a UTR exists | none |
| `date`, `time` | dd Mon yyyy, Mon dd yyyy, yyyy-mm-dd, dd/mm/yyyy, dd/mm/yy; 12h and 24h clocks | none or invalid calendar date |
| `paymentApp` | the adapter that matched, else a signature scan | `unknown` |
| `status` | failed > pending > success > unknown | |
| `accountHint`, `note` | "Paid by HDFC Bank ****1234", "Remarks: …" | none |
| `amountCandidates` | every non-excluded amount seen | |
| `warnings` | one entry per missing or doubtful field | |

`canSaveImportedTransaction(tx)` is the save guard: an amount, a known direction and a status that is not `failed`.

## Rules the parser keeps

- **Never invents.** A field the text does not state stays `null` and appears in `warnings`.
- **Not every receipt is an expense.** `direction` is `income` for money received and `unknown` when the text does not say; the review screen asks rather than assumes.
- **Failed and pending are never success.** The status regexes run in that order; "failed" anywhere wins.
- **Several amounts.** Balances, cashback, coupons, rewards, limits and "available" lines are excluded. Among the rest, amounts on a line with a payment verb win; several different ones of equal standing pick the first and add `ambiguous_amount`, with all of them in `amountCandidates` for the user to choose.
- **The UPI reference beats app ids.** A UTR / UPI ref / UPI transaction id is the duplicate key (SPENDLY-808); the app's own id is display-only.
- **Generic first, adapters for anchors.** Every text goes through the generic pass; a matching adapter (Google Pay, PhonePe, Paytm, BHIM) overrides only the fields it is sure of.

## Adapters

| Adapter | Signature | Anchors |
|---|---|---|
| `googlePayParser` | "Google Pay", "gpay", `gpay.app.goo.gl`, "Google transaction ID" | "Paid ₹X to Y", "₹X paid to Y", "Payment of ₹X to Y is successful", "You received ₹X from Y", UPI transaction ID, Google transaction ID |
| `phonePeParser` | "PhonePe", `T` + 19–22 digits | label-then-value lines (Paid to / Received from / Transaction ID / Paid by), UTR preferred over the T-id |
| `paytmParser` | "Paytm" | "To:", "Received from:", "From: <bank> - 1234", UPI Ref No, Order ID, "Money Sent/Received" |
| `bhimParser` | "BHIM" | "Amount:", "To: Name (vpa)", "From:" (payer, ignored on money out), UPI Ref No, "Remarks:" |
| `genericUpiParser` | always | everything in `common.ts` |

The fixtures in `extract.test.ts` are **representative**, built from the formats these apps have used publicly. They are not yet verified against a share captured on a device; `docs/UPI_SHARE_IMPORT.md` (SPENDLY-809) records which were. A format change shows up as a failing fixture, and a new format is a new fixture plus, if needed, a new anchor.

## Files
- New: `shared/utils/upiImport/{types,common,extract,index}.ts`, `shared/utils/upiImport/parsers/{googlePayParser,phonePeParser,paytmParser,bhimParser,genericUpiParser}.ts`, `common.test.ts`, `extract.test.ts`, this doc.
- Changed: the epic tracker.

## Tests
- `npx vitest run shared/utils/upiImport` → 2 files, 33 tests: amounts (commas, decimals, exclusions, ambiguity, bounds), direction, status precedence, VPA vs email, reference precedence, dates and times, counterparty cleaning, account hints, app detection, and the scenarios 1, 1b, 2, 3, 5, 6, 11, 12 plus BHIM, pending, unknown app, unknown direction and missing fields.
- `npm run typecheck:shared`, `npx tsc -p tsconfig.json --noEmit`.
