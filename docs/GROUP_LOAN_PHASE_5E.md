# Group Loan, Phase 5E: End-to-End Integration and Regression Audit

**Scope: audit only.** No production code, Firestore rules, or Supabase schema was changed. `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched. Nothing deployed, nothing committed. This re-verifies against **current source**, not prior phase docs — several findings below are new, not repeats of Phase 5A/5C.

## 1. Complete workflow trace

| Step | UI → hook → builder | Wired? | Notes |
|---|---|---|---|
| Create loan | (loan creation screen, not loan.tsx) → `useGroupFundActions.createLoan` → `buildCreateGroupLoan` | ✅ | `run()`, idempotent on `loanId` |
| **Disbursement** | `loan.tsx:271-275` button (shown only when `status === "active" && disbursed === 0`) → `GroupLoanDisbursementSheet` → `disburseLoan` → `buildLoanDisbursement` | ✅ | Once-per-loan enforced **both** client-side (`GroupLoanDisbursementSheet.tsx:76-77`, `loan_already_disbursed`/`exceeds_principal` pre-checks) and in the builder; button disappears once `disbursedPrincipal > 0` |
| Member contributions/dues | `GroupFundLoanDuesSection` → `loan.tsx:419-442` `GroupFundEventSheet` (`lockPurposeId={loan.purposeId}`) → `addContribution` → `buildContribution` | ✅ | Purpose correctly locked per Phase 4F correction |
| **Plain bank repayment** | `GroupLoanRepaymentSheet` (`mode="record"`, no advance) → `recordLoanRepayment` → `buildLoanRepayment` (ordinary outbox) | ✅ | Routing confirmed in code, not just comments (`GroupLoanRepaymentSheet.tsx:190-196`) |
| **Repayment with organiser advance** | Same sheet, advance field filled → `repayWithAdvance` (trusted backend) | ✅ wired, ⚠️ **inert in production** | See §3 |
| **Reversal of advance repayment** | `loan.tsx:206-207` → `advanceActions.reverseAdvanceRepayment` (trusted backend) | ✅ wired, ⚠️ **inert in production** | Plain-repayment reversal correctly uses ordinary `actions.reverse` instead (line 208) |
| **Correction (any repayment)** | `GroupLoanRepaymentSheet` (`mode="correct"`) → `correctRepayment` (trusted backend, unconditional) | ✅ wired, ⚠️ **inert in production** | No ordinary-path correction exists at all — by design (budget) |
| **Advance reimbursement** | `loan.tsx:313-317` ("Pay back the organiser", shown only when `owedToOrganiser > 0`) → `GroupLoanAdvanceReimbursementSheet` → `reimburseAdvance` → `buildAdvanceReimbursement` | ✅ | Confirmed reachable; **not** one of the orphaned builders Phase 5A found — it was wired in Phase 5B and remains wired |
| **Closure** | `loan.tsx:276-280` (shown only when outstanding ≈ 0) → confirmation dialog → `closeLoan` → `buildCloseGroupLoan` | ✅ | |
| **Reopening** | `loan.tsx:281-285` (shown only when `status === "closed"`) → `GroupLoanReopenSheet` → `reopenLoan` → `buildReopenGroupLoan` | ✅ | Reason/approval required in the sheet itself, not just the builder (not re-inspected line-by-line this phase, re-confirmed via Phase 5B's own test coverage still passing) |
| **Allocation changes** | `GroupLoanAllocationSection` → `GroupLoanAllocationChangeSheet` → `changeLoanAllocation` → `buildLoanAllocationChange` | ✅ | Gated on `loan.status === "active"` (`GroupLoanAllocationSection.tsx:111`) |

**All three previously-orphaned builders (Phase 5A's finding) are confirmed actually wired and reachable** — this is not stale documentation.

## 2. Financial reconciliation findings

**[HIGH] `shared/utils/netWorth.ts` / `hooks/useUnifiedNetWorth.ts` / `scripts/lib/snapshotDailyCore.ts` — organiser advance receivable is never actually computed or passed into net worth.**
`composeNetWorth` accepts `groupFundAdvancesOwed` as an asset input (comment: "the organiser-advance-owed... counted exactly once"), and `totalGroupLoanAdvancesOwed(loans)` exists in `groupLoanMath.ts` to compute it. But grep across the whole repo shows **no call site ever calls `totalGroupLoanAdvancesOwed` and passes its result as `groupFundAdvancesOwed`** — not in `useUnifiedNetWorth.ts` (which only wires `groupFundHeld`), not in the daily snapshot job. The parameter silently defaults to `0`.
**Failure scenario:** an organiser personally covers part of a bank repayment (the already-built "Organiser advance" field in `GroupLoanRepaymentSheet`). Once that path is enabled, the group owes that organiser money — but net worth (live and the daily snapshot) will never show it as an asset. Net worth is understated by exactly the owed amount for as long as it's outstanding. This is a real gap in a feature that's otherwise fully built, not a documentation lag — `totalGroupLoanAdvancesOwed` is Dead Code from net worth's point of view today.

**[MEDIUM] `hooks/useGroupFundLoan.ts:12-13` — this collection has no Supabase read-model switch.**
Every other Group Fund read (`useGroupFunds`) goes through `useReadModelSource`. `useGroupFundLoans` (the loan document itself) reads Firestore directly with a permanent `onSnapshot` listener, and its own comment says so explicitly ("this collection has no read-model switch wired yet"). This contradicts the mandatory rule in `CLAUDE.md` ("Every new feature is built for both Firebase and Supabase... Not doing so is a defect, not a follow-up"), even though the **write** side (`group_fund_loans` TableSpec, dual-write via `commitMutations`) was built correctly. The existing guard tests (`providerSwitch.test.ts`, `listenersOff.test.ts`) do **not** catch this, because they only check collections that are already registered in the switch — they don't enforce that every `TableSpec` collection gets one. Confirmed by running both tests clean (374/374 total across all read-model guards) — this gap is real and currently undetected by the guard suite, not a false negative on my part.
**Failure scenario:** no financial-correctness bug today (Firestore is still authoritative and always consulted), but it's a structural miss: the loan screen can never benefit from the Supabase-first reads rollout (SPENDLY-586), and nothing will catch a future regression here the way `listenersOff.test.ts` catches one for `groupFunds`.

**[LOW] `firestore/groupFundLoans.rules.test.ts` DIAGNOSTIC tests confirm `loan.totals.advanceRepaid` is still only globally bounded, not tied to its linked event** (Phase 5C found this; Phase 5D tried the exact fix and reverted it — see `GROUP_LOAN_PHASE_5D.md`). Re-confirmed still true and unchanged this phase. Judged narrow (fund `heldByAccount` stays exact regardless) and already fully documented; no new information this phase beyond "still true."

**[LOW] `shared/utils/groupLoanMath.ts` `compareScheduleToActual` — built and unit-tested, but has zero UI caller.** `loan.tsx` shows the frozen projected schedule and the actual-repayment totals as two separate sections with only a manual-comparison disclaimer; the per-month `variance` and `outsideSchedule` (off-schedule payments) this pure function already computes are never rendered anywhere. Not a correctness bug (projected and actual figures are never conflated), but a missed integrity signal: a materially early, late, or partial month never gets flagged to the user, who would have to notice it by eye.

**No issue found:** `allocationFor`/`memberDuesFor` correctly use `effectivePeriod <= period`, so a mid-loan allocation change applies starting exactly at its effective month and never retroactively (`allocation_retroactive`/`allocation_not_after_previous` guard this) — no off-by-one at the boundary month.

## 3. UI and integration findings

**[CRITICAL for current usability, but deliberate/expected] The entire organiser-advance and correction workflow is inert in production.**
`netlify/functions/group-loan-advance-ops.ts:359`: `enabled: () => process.env.GROUP_LOAN_ADVANCE_OPS_ENABLED === "true"`. This env var is unset in production (confirmed: no `.env`/config reference sets it anywhere in the repo), so **every** call to `repayWithAdvance`, `reverseAdvanceRepayment`, and `correctRepayment` gets a 503 today. Concretely, in the live app right now: the "Organiser advance" field in `GroupLoanRepaymentSheet` and the entire "Correct details" action on any repayment **accept input and always fail** with "This isn't available yet. Please use the usual way to record this." — a clear, non-crashing message (`groupLoanAdvanceRemote.ts:132`), but there is genuinely no workaround for a correction (no ordinary-path correction exists at all by design). This matches the explicit, deliberate Phase 3B.1 disable switch and this phase's own constraint ("do not enable `GROUP_LOAN_ADVANCE_OPS_ENABLED`") — **not a bug**, but it means three of the eight traced workflow steps are currently non-functional for real users, which must factor into the production-readiness call below.

**Sharper framing of the same gap (worth calling out on its own):** the error message's wording — "Please use the usual way to record this" — is actively misleading for the **correction** case specifically, since no ordinary-path correction exists at all (by design, over the rule-expression budget). An organiser who taps "Correct details" to fix a typo'd repayment amount gets a message implying a working alternative that does not exist, with no upfront signal (disabled state, banner, or tooltip) before they fill out the whole form and submit. The "Organiser advance" field and "Correct details" action are both fully visible and enabled for every repayment today, not conditionally hidden behind the flag — so this is reachable by any user, not a theoretical edge case. Recommend either disabling/hiding these two controls client-side while the flag is off, or changing the message to not imply a nonexistent workaround, ahead of general release.

**[LOW] `loan.tsx` "Remaining to disburse" stat** stays permanently visible and nonzero after a loan's single, one-shot disbursement (Phase 4H's deliberate constraint) — since there is no second disbursement, this figure is stuck forever and could read as a bug rather than a deliberate single-disbursement design to someone unfamiliar with that decision.

**[LOW] Pagination/history visibility** (`loan.tsx:320-389`): correctly caveated — the empty/partial states explicitly say "an earlier repayment may not be loaded yet" rather than implying completeness, and `history.hasMore` is distinguished from "more repayments remain." No issue found.

**[LOW] Offline/idempotency**: ordinary writes (disbursement, repayment, contribution, allocation change, closure, reopening, reimbursement) all go through `commitMutations`/the outbox, each keyed by a minted `eventId` or the loan's own `version` — consistent with the rest of the app. The trusted-backend actions are deliberately online-only with their own in-flight de-dup (`useGroupLoanAdvanceActions.ts:35,39,43,57`) — consistent with the documented, accepted design (mirrors `ganeshDrawClient.ts`).

No missing actions, inaccessible screens, or incorrect button visibility were found beyond what's listed above — every button's visibility condition (`loan.status`, `disbursed === 0`, `owedToOrganiser > 0`, outstanding ≈ 0) was checked against the actual JSX and matches the real state in each case.

## 4. Security findings

Audited `netlify/functions/group-loan-advance-ops.ts` + `shared/utils/groupLoanAdvanceOpsCore.ts` (the trusted backend handling `repay_with_advance`, `reverse_repayment`, `correct_repayment`) against current source:

- **Auth and ownership**: requires a `Bearer` token, verified via Admin SDK `verifyIdToken`, rejects duress-suffixed uids. All reads/writes are scoped to `users/${uid}/...` paths derived from the verified token's own uid — cross-user access is structurally impossible, not merely checked. **No gap.**
- **Idempotency**: create ops use `txn.create()`, update ops use `txn.update()` — matches project convention. A retry whose `create()` collides returns `alreadyApplied: true` with current state rather than re-applying or erroring.
- **Server-side validation rigor**: the handler calls the same pure builders the client uses (`planGroupLoanAdvanceOp`), independently re-deriving fund/loan/event linkage and rejecting mismatches (`fund_mismatch`, `target_event_mismatch`, `loan_version_stale`) rather than trusting the request body. **No gap.**
- **`advanceRepaid`-vs-event gap**: this trusted backend has no mode for advance reimbursement at all — `reimburseAdvance` only ever goes through the ordinary client path, which enforces just the global bound. The gap documented in Phase 5C/5D is therefore **fully open on every live path**; nothing server-side independently closes it. Confirms, does not newly discover, Phase 5D's own conclusion.
- **Other write paths**: no cron, admin script, or direct-write path was found that can mutate a `GroupLoan` document outside the ordinary rules or this trusted backend.

No new security gap found beyond the already-documented, already-reverted Phase 5D limitation (§2, LOW). Full rules suite and the trusted-backend's own test file re-run clean this phase as part of verification (see §5) — no regression.

## 5. Test results

| Suite | Result |
|---|---|
| `firestore/groupFundLoans.rules.test.ts` (targeted) | 40/41 passed, 1 skipped |
| `npm run test:rules` (full, 43 files) | 780/781 passed, 1 skipped |
| Read-model guards (`readModelWriteHooks`, `readmodelServerPush`, `providerSwitch`, `listenersOff`, `mapping`, `readmodelCrossUserIndexes`) | 374/374 passed |
| Group Loan unit tests (`groupFundWrites`, `groupLoanMath`, `groupFundMath`, `groupFundModel`, `groupFundMessages`, `groupLoanAccounting`, `groupLoanPrincipals`, `groupLoanWrites`) | 185/185 passed |
| `netlify/functions/group-loan-advance-ops.test.ts` (trusted-backend) | 13/13 passed |
| `tsc -p tsconfig.json --noEmit` | clean |

No temporary test was added — every finding above was confirmed by reading actual source and cross-referencing it against actual call sites (`grep -rn`), not by writing new code.

## 6. Issues by priority

1. **[High]** Wire `totalGroupLoanAdvancesOwed` into `useUnifiedNetWorth.ts` and `scripts/lib/snapshotDailyCore.ts` as `groupFundAdvancesOwed`, the same way `groupFundHeld` is already wired — restores a financial-correctness guarantee the architecture was already built for. This should land before any advance-carrying repayment is ever recorded for real.
2. **[High]** Before the "Organiser advance" field and "Correct details" action are ever exposed to real users, either disable/hide them client-side while `GROUP_LOAN_ADVANCE_OPS_ENABLED` is off, or fix the error copy so it doesn't imply a working "usual way" alternative for a correction, which doesn't exist by design. Low engineering cost, directly prevents a confusing dead-end.
3. **[Medium]** Give `groupFundLoans` a real Supabase read switch via `useReadModelSource` in `useGroupFundLoan.ts`, to close the dual-read gap and bring the loan screen under the same guard coverage (`listenersOff.test.ts`) every other Group Fund read already has.
4. **[Low]** Surface `compareScheduleToActual`'s per-month variance/off-schedule signal in `loan.tsx` instead of leaving the projected-vs-actual comparison to the user's eye.
5. **[Low]** No action needed — both already-documented items (advanceRepaid budget limitation, advance-ops disabled in prod) are deliberate, known states with their own docs (`GROUP_LOAN_PHASE_5D.md`, `GROUP_LOAN_PHASE_3B_1.md`).

## 7. Production-readiness assessment

**Not yet fully production-ready**, for two distinct reasons of different severity:
- **Functional gap (expected, reversible by flipping one env var once 3B.3's dual-write is approved for production):** the organiser-advance and correction workflows are completely inert today. Until `GROUP_LOAN_ADVANCE_OPS_ENABLED=true` is set, any organiser who tries to record a self-funded top-up or correct a mis-entered repayment hits a dead end.
- **Real defect, not yet flagged anywhere else (new this phase):** net worth silently omits the organiser-advance receivable. This is independent of the advance-ops flag — the mechanism it would need (`totalGroupLoanAdvancesOwed`) is pure, already-tested, and unrelated to the trusted backend; it's simply never called. **This should be fixed before any advance-carrying repayment is ever recorded in production**, since the asset-side gap only manifests once an advance actually exists.

Everything else traced in this phase — the ordinary disbursement/repayment/contribution/closure/reopening/allocation lifecycle, its rules coverage, and its read-model write-side dual-write — is in good, tested, correctly-wired shape.

**Stopping here per instruction — no fixes applied, no next phase started, nothing committed.**
