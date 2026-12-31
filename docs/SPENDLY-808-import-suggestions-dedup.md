# SPENDLY-808: Import merchant and category suggestion, duplicate detection, provenance fields

Part of [SPENDLY-804](SPENDLY-804-upi-share-import.md). Everything a Review Transaction screen needs between "parsed" and "saved": what to call the counterparty, which category to propose, whether this payment is already in the ledger, and how to mark the row once saved.

## Merchant and category suggestion (`shared/utils/upiImport/suggest.ts`)
`suggestForImport(tx, merchantOverrides)` → `ImportSuggestion`.
- Builds the resolver text from the merchant name and the VPA, then calls the existing `resolveMerchant` (SPENDLY-186). The registry's aliases and VPA-local rule mean `swiggy@upi` resolves to Swiggy even with no name; the user's own `merchantOverrides` (alias corrections) win over the registry.
- The category comes from `merchantCategorySuggestion` (high/medium merchant matches only), else from the note keyword rules over "name + remark" (low confidence), else nothing. `provenance` says which, so the screen can explain the suggestion.
- An income gets `incomeSource: "Other Income"` and no expense category.
- Suggestions only: nothing is written, and the review screen lets the user change every one of them. No registry changes were needed: Swiggy, Zomato, Uber, Ola, Amazon, Flipkart, Apollo Pharmacy and Netflix already map to their categories.

## Duplicate detection (`shared/utils/upiImport/duplicates.ts`, `lib/upiImportDuplicates.ts`)
| Strength | Rule | Effect |
|---|---|---|
| **hard** | a saved expense or income carries the same `upiReferenceId` (compared without case or separators) | the save is blocked; the screen shows the existing row |
| **soft** | same amount and date, counterparty equal or unknown, no reference to compare | a "possible duplicate" warning; the user may still save |

- A saved row with a *different* reference is a different payment, never a duplicate. A hard match is never repeated as a soft one. Soft-deleted rows do not count. The soft check is direction-aware.
- **R4.3a:** the hard check runs on Firestore at save time through `findSavedByUpiReference(uid, referenceId)`: two equality queries (`expenses`, `incomes`) on `upiReferenceId`, at most five rows each, through the metered `getDocs`. No composite index is needed. When Firestore is unreachable the function throws, and the review screen (SPENDLY-809) decides: it tells the user the check could not run rather than saving blind.
- The soft check runs over the ledger window the app already holds.

## Provenance fields
`Expense` and `Income` (`shared/types/expense.ts`) gain optional `importSource: "upi_share"`, `importSourceApp`, `importMethod: "text" | "ocr"`, `upiReferenceId`, `upiId`, grouped as `ImportProvenance`. `CreateExpenseInput` / `CreateIncomeInput` take `provenance?`; `createExpense` / `createIncome` spread `provenanceFields(...)` (`shared/utils/upiImport/provenance.ts`), which adds **nothing** when absent, so a typed-in row is byte-identical to before.

- **Rules:** `expenses` and `incomes` validate `amount` and `date` only (`personalMoneyWellFormed`), with no key whitelist, so no rules change and no deploy.
- **Read model:** nothing filters or sorts on these fields in SQL; they stay in the `doc` jsonb (R2.2). No migration, no `TableSpec` change, no `EXTRA_CHANGE_FIELDS` (they are not timestamps). The write still goes through `createExpense` → `commitMutations`, so the existing write hooks cover it.

## Files
- New: `shared/utils/upiImport/suggest.ts` (+ test), `shared/utils/upiImport/duplicates.ts` (+ test), `lib/upiImportDuplicates.ts`, `shared/utils/upiImport/provenance.ts` (+ test), this doc.
- Changed: `shared/types/expense.ts`, `services/ledger/createLedgerTransaction.ts`, `shared/utils/upiImport/index.ts`, the epic tracker.

## Tests
- `npx vitest run shared/utils/upiImport` plus `services/ledger/mutateLedgerTransaction.test.ts`, `shared/utils/readModel/mapping.test.ts` and `lib/readModelWriteHooks.test.ts` as guards.
- `npm run typecheck:shared`, `npx tsc -p tsconfig.json --noEmit`.
