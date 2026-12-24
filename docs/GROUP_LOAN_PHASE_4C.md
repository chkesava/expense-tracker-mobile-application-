# Group Loan, Phase 4C: Ordinary Loan Write Actions

**Follows:** `GROUP_LOAN_PHASE_4A_UI_PLAN.md` (§4, implementation sequence step 2 — "4C — Ordinary loan write actions"), `GROUP_LOAN_PHASE_4B.md`. Implements the three ordinary (outbox) Group Loan writes the plan identified as having zero client caller. **No screen or component was built or changed. No financial calculation was added anywhere — every number still comes from the existing, unchanged builders.**

## What changed

Added three new methods to the existing `hooks/useGroupFundActions.ts`, per the plan's own lean (§7: "keep `useGroupLoanAdvanceActions` separate... current lean: keep ordinary loan writes alongside the ordinary fund actions"):

- **`createLoan(fundId, input: CreateGroupLoanInput)`** → `buildCreateGroupLoan`.
- **`disburseLoan(fundId, loanId, eventId, input: LoanDisbursementInput)`** → `buildLoanDisbursement`.
- **`recordLoanRepayment(fundId, loanId, eventId, input: Omit<LoanRepaymentInput, "advance">)`** → `buildLoanRepayment`.

Plus `newLoanId()`, exposed the same way `newFundId()`/`newKey()` already are, wrapping the already-existing `newGroupFundLoanId` from `services/groupFunds/groupFundStore.ts` (built in an earlier backend phase, never previously exposed to a hook).

**`useGroupLoanAdvanceActions.ts` (the trusted-backend hook, Phase 3B.2) was not touched** — confirmed by `git status`: it does not appear in this phase's diff at all.

## Implementation details

### Reusing `run()` exactly, for `createLoan`

`createLoan` uses the **existing, completely unmodified** `run()` wrapper — the same one `createFund`/`editFund`/`addContribution`/etc. already use. It mirrors `createFund`'s own idempotency pattern exactly: the loan's own id (`input.loanId`, minted once via `newLoanId()` and reused on retry) is passed as `run()`'s `eventId` argument, since a loan's *creation* has no separate event — the loan document itself is the idempotent artifact, just as a fund's own id is for `createFund`. `buildCreateGroupLoan` already refuses a second active loan (`loan_active_exists`) and a duplicate loan id/purpose (`loan_exists`) on its own — **not re-checked in the hook**, so no financial or state validation is duplicated here.

### A new `runLoan()` wrapper, for `disburseLoan` and `recordLoanRepayment`

`buildLoanDisbursement` and `buildLoanRepayment` both need the **loan** document, not just the fund (`activeLoanIssues(fund, loan)` is the first thing both builders check). `run()`'s existing signature only loads the fund, and per the strict instruction to preserve every existing operation exactly, **`run()` itself was not touched or extended** — a sibling, `runLoan()`, was added instead, with the identical commit/error-handling shape (same `GroupFundInvalidError` → `groupFundIssueMessage` mapping, same `writeSavedMessage` toast, same `onLateFailure` handler), but loading **both** `loadGroupFund(uid, fundId)` and `loadGroupFundLoan(uid, loanId)` (in parallel, via `Promise.all`) before calling `build`. Both loaders already existed in `services/groupFunds/groupFundStore.ts` (used today only by the trusted-backend function's own `readCurrent`) and are reused unchanged — R4.3a is satisfied the same way `run()` already satisfies it for the fund: writers build from Firestore, never from a read-model copy (there is no read-model copy of a loan document to accidentally build from anyway, per `loadGroupFundLoan`'s own comment).

### Respecting `activeLoanId` and loan status

Neither new hook method re-implements the "is this the fund's active loan" or "is it still open" checks — both are the builders' own `activeLoanIssues(fund, loan)` (checked first thing inside `buildLoanDisbursement`/`buildLoanRepayment`, returning `loan_unknown`/`loan_closed` as appropriate), which `commitGroupFundWrite` already turns into a `GroupFundInvalidError` the hook's existing error path already handles (`groupFundIssueMessage(error.issues)` — unchanged, already covers these issue codes from the backend/rules phases).

### Stable event ids, idempotency preserved

- `createLoan`: the loan's own id is the idempotency key (matches `createFund`).
- `disburseLoan`/`recordLoanRepayment`: take an explicit `eventId` parameter, exactly like `addContribution`/`recordPayout`/every other per-event action — a future caller mints it once (via the existing `newEventId()`, already exposed) and must reuse it on retry. No id is minted inside either new method, so there is no code path that could re-mint one on a retry.

### Keeping the advance path exclusively on the trusted backend

`recordLoanRepayment`'s input type is `Omit<LoanRepaymentInput, "advance">` — **not** `LoanRepaymentInput` with `advance` merely left undefined. This is deliberate, not an oversight: Phase 3A.3 found that an advance-carrying repayment hits the Firestore rule-evaluation budget on the ordinary client-write path, which is exactly why the trusted backend (`useGroupLoanAdvanceActions.repayWithAdvance`, Phase 3B.1–3B.3) exists. Typing the ordinary action to exclude `advance` entirely makes it impossible for a future screen to accidentally route an advance-carrying repayment through the path known to fail, rather than relying on a runtime check or a comment alone.

## Files changed

| File | Change |
|---|---|
| `hooks/useGroupFundActions.ts` | **Purely additive**: 100 insertions, 0 deletions, 0 lines modified (confirmed via `git diff --stat`). New imports (`buildCreateGroupLoan`, `buildLoanDisbursement`, `buildLoanRepayment`, their input types, `loadGroupFundLoan`, `newGroupFundLoanId`, `GroupLoan`), a new `runLoan` wrapper, `newLoanId`, `createLoan`, `disburseLoan`, `recordLoanRepayment`, and the three added to the hook's returned object |

No other file was changed. `useGroupLoanAdvanceActions.ts`, every builder in `shared/utils/groupFundWrites.ts`, `firestore.rules`, Supabase, and every screen/component are untouched.

## Validation results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0, no errors** |
| Group Loan builder/backend suites (unchanged; rerun to confirm no regression) | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupLoanAdvanceOpsCore.test.ts netlify/functions/group-loan-advance-ops.test.ts services/groupFunds/groupLoanAdvanceRemote.test.ts shared/utils/groupLoanAdvanceGuard.test.ts` | **6 files, 109/109 passed** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,624/9,624 passed** |

No test file needed changes — the three new builders already have full coverage in `shared/utils/groupFundWrites.test.ts` (unchanged this phase), and this repo has **zero `hooks/*.test.ts` files for any hook** (confirmed directly: `find hooks -iname "*.test.ts"` returns nothing), a standing, documented convention noted in Phase 3B.2's own report — hooks here are thin plumbing over already-tested pure builders, verified by manual QA rather than a hook-level test harness this project doesn't have.

## Unresolved issues / manual QA still required

1. **Nothing calls these three new methods yet** — by design (§4A's plan puts the Create Loan sheet in 4D, the dashboard/repayment UI in 4E–4G). They exist and type-check correctly but are inert until wired to a screen, exactly like `useGroupLoanAdvanceActions` was after Phase 3B.2.
2. **No manual QA is possible yet** for this phase specifically, since there is no UI calling these actions — the next phase that adds a screen (4D onward) is where real device/Expo-web QA becomes meaningful for this code.
3. **`disburseLoan`'s `eventId` parameter**: unlike `createLoan` (whose idempotency is structural — the loan id itself), `disburseLoan` relies on the caller minting and reusing an event id correctly, the same trust every other per-event action in this hook already places in its caller (the sheet component). No different risk than the existing pattern, just worth naming for the next phase's screen implementation.

**Stopping here, as instructed. Not proceeding to Phase 4D. Waiting for review.**
