# Group Loan, Phase 4H: Bank Disbursement UI

**Follows:** `GROUP_LOAN_PHASE_3A_2.md` (the disbursement builder's own correction), `GROUP_LOAN_PHASE_4C.md` (`disburseLoan`, built there, called here for the first time), `GROUP_LOAN_PHASE_4E.md`–`4G.md` (Loan Overview screen, repayment sheet patterns). **No financial builder, Firestore rule, Supabase schema, or trusted-backend file was touched.** `GROUP_LOAN_ADVANCE_OPS_ENABLED` is not referenced anywhere in this phase's two files (confirmed by grep). Nothing was deployed.

## Stopped and reported before implementing — scope resolved with the user

Per this phase's own instruction ("do not modify financial calculations… unless genuinely required. Stop and report before making such changes"), `buildLoanDisbursement` (`shared/utils/groupFundWrites.ts:1547-1590`) was inspected **before writing any UI code**, specifically because requirement 4 asked for "support multiple partial disbursements." The builder has a hard, documented, intentional invariant:

```ts
if (paise(active.totals.disbursedPrincipal ?? 0) > 0) return fail("loan_already_disbursed");
```

its own comment states it "records the bank's actual disbursement, **once per loan (R1)**." No second builder or code path anywhere allows an additional disbursement once one is recorded (confirmed by searching every disbursement-related reference in the file).

This was reported to the user as a direct conflict with requirement 4, with three options. **The user chose: build against the existing, unmodified single-disbursement invariant** — requirement 4 is satisfied as "the UI never assumes the full sanctioned amount was disbursed automatically" (requirement 5, already a hard requirement regardless), not as "allow several disbursement events." No financial builder was touched as a result of this decision.

## What was built

### 1. `components/groupFunds/GroupLoanDisbursementSheet.tsx` (new)

Captures exactly the brief's four fields: amount received, date, bank reference (optional), note (optional). **Deliberately has no account field at all** — not merely "accountId left blank," the component has no UI concept of an account, matching `buildLoanDisbursement`'s own Phase 3A.2 correction verbatim: *"a disbursement is NOT proof the money reached one of the organiser's own tracked accounts… it writes no `accountEntries` row, no account balance leg, and is never classified as personal income."* Requirement 8 is satisfied structurally, not by omission alone — there is no code path in this component that could produce an account entry.

**Validation reuses the exact same pure checks the builder itself calls**, not a parallel implementation: `validateGroupFundAmount`, `validateDate`, `validateOptionalText` (all already exported from `shared/utils/groupFundModel.ts`, already used internally by the builder's own private `checkMoneyInput` helper). On top of those, two plain bound/state comparisons mirror the builder's own two extra checks:
```ts
if (issues.length === 0 && amountValue > loan.sanctionedPrincipal) issues.push("exceeds_principal");
if (issues.length === 0 && (loan.totals.disbursedPrincipal ?? 0) > 0) issues.push("loan_already_disbursed");
```
Neither is a recalculation of anything — both compare already-known numbers already on screen, using the **existing** issue codes and the **existing** message map (`groupFundIssueMessage`, unchanged — `exceeds_principal`/`loan_already_disbursed` were already defined there from the builder's own earlier phase). The builder remains the authoritative gate either way; this only improves the error a user sees before a round trip, exactly the same pattern Phase 4G's own correction established for `buildLoanRepaymentCorrection`.

**Idempotency**: the event id is minted once (`newEventId()`) on first submit attempt and reused on every retry (`eventIdRef`), the same pattern every other Group Fund/Group Loan write in this app already uses — no new idempotency mechanism invented.

### 2. `app/(app)/group-funds/[id]/loan.tsx` — one button, one piece of state, one sheet render

A **"Record bank disbursement"** button was added to the existing "Loan overview" section (Phase 4E), shown only when `loan.status === "active" && disbursed === 0` — the UI-level mirror of the builder's own authoritative `loan_closed`/`loan_already_disbursed` gates, not a replacement for them. Submits through `actions.disburseLoan` — **the existing Phase 4C hook action, called unmodified**, which itself calls the existing, unmodified `buildLoanDisbursement` through the existing, unmodified `run()`/`commitGroupFundWrite` outbox path.

**Requirement 3's four display figures were already all present on this screen from Phase 4E** (sanctioned principal, interest-bearing principal, "Disbursed so far," "Remaining to disburse") — re-confirmed by inspection before writing any code, so nothing new needed to be displayed; this phase only needed to add the action that fills those existing figures in for the first time.

## Accounting behavior — restrictions and how each is satisfied

| Restriction | How it's satisfied |
|---|---|
| Never automatically assume the full sanctioned amount was disbursed | The amount field starts empty; nothing pre-fills it from `loan.sanctionedPrincipal`. "Remaining to disburse" (Phase 4E, unchanged) already shows `sanctioned − disbursed`, never assuming the gap is zero. |
| Prevent disbursement exceeding the remaining sanctioned amount; keep the builder authoritative | The sheet's own `exceeds_principal` pre-check (§1) catches it before submission; `buildLoanDisbursement`'s own identical check (unmodified) is the real, final gate regardless. |
| Use the existing builder and Phase 4C action/outbox architecture; preserve idempotency and retry | `actions.disburseLoan` (Phase 4C, unmodified) → `buildLoanDisbursement` (unmodified) → `commitGroupFundWrite`/outbox (unmodified). Event id minted once, reused on retry. |
| Accountless: no account entries, no personal balance change, never income | No account field exists in the sheet; `LoanDisbursementInput` has no `accountId` field to begin with (confirmed in the type, unchanged); the builder's own `moneyPlan(ctx, fund, [event], [])` call (empty account-entries array) is untouched. |
| Preserve existing Group Fund and Group Loan behavior | Zero lines changed in any builder, hook action, or any other screen/component; `git status` confirms only the two files listed above. |

## Tests and results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| Existing disbursement coverage, re-confirmed (not modified) | Searched test files for `buildLoanDisbursement`; found `shared/utils/groupLoanAccounting.test.ts` and `shared/utils/groupLoanPrincipals.test.ts` already assert `issuesOf(disburse(s, "d2", 20_000))` → `["loan_already_disbursed"]` and `issuesOf(disburse(withLoan(), "d1", 120_000.01))` → `["exceeds_principal"]` — exactly the two bound checks this phase's UI pre-check mirrors | **Confirmed existing, unmodified** |
| Group Loan/Group Fund suites | `npx vitest run shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanPrincipals.test.ts shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMessages.test.ts shared/utils/groupFundModel.test.ts` | **6 files, 118/118 passed** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,629/9,629 passed** (clean, no flake this run) |

**No new test was added.** Per the brief's own instruction ("add tests only where existing coverage is insufficient"), existing coverage of `buildLoanDisbursement`'s two key bound checks (`exceeds_principal`, `loan_already_disbursed`) was located and confirmed sufficient before concluding none was needed — this repo's standing UI-only convention (no screen/component render harness) covers the rest, since the new sheet introduces no new pure logic of its own.

## Files changed

| File | Change |
|---|---|
| `components/groupFunds/GroupLoanDisbursementSheet.tsx` | **New** |
| `app/(app)/group-funds/[id]/loan.tsx` | +17 lines: import, `disbursing` state, the new button (gated on `loan.status === "active" && disbursed === 0`), the sheet render |
| `docs/GROUP_LOAN_PHASE_4H.md` | **New**, this document |

## Limitations

1. **Single disbursement only** — by the user's own explicit choice this phase (see the top section), not an oversight. A loan whose bank disbursement genuinely happens in several tranches has no way to record the later ones through this UI; the builder itself would need a deliberate, separately-reviewed change to support that, which was explicitly declined for this phase.
2. **"Remaining to disburse" can show a nonzero amount that can never actually be recorded** once the loan's single disbursement is done — a direct, visible consequence of the single-disbursement invariant, not a bug in this phase's own code. Worth the user's attention if this surprises anyone using the screen.

## Manual QA still required

Per this project's standing convention (no automated screen-rendering harness; the user verifies UI changes on a running app with demo data):
1. Record a disbursement and confirm "Disbursed so far"/"Remaining to disburse" (Phase 4E's existing figures) update correctly, and the "Record bank disbursement" button disappears afterward.
2. Confirm the button doesn't appear at all on a closed loan.
3. Confirm entering an amount above the sanctioned principal shows the `exceeds_principal` message before any network/outbox write is attempted.
4. Confirm the disbursement event never appears in — and has no effect on — any personal account's balance or the dashboard's income figures.

**Stopping here, as instructed. Not starting another phase. Waiting for review.**
