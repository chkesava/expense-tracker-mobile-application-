# Group Loan, Phase 5D: Advance Reimbursement Integrity Fix

**Follows:** `GROUP_LOAN_PHASE_5C.md`. **Outcome: the proposed exact validation was implemented, measured, and reverted** — it broke multiple legitimate operations by exceeding the Firestore emulator's "maximum of 1000 expressions" rule-evaluation budget, per the user's explicit instruction to revert rather than force a workaround. Nothing committed, nothing deployed, `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched, no Supabase/schema change, no Docker interaction.

## 1. What was attempted

`groupFundLoanMoneyUpdate` already ties `principalRepaid`, `interestPaid`, and `disbursedPrincipal` exactly to their linked event via `goalMoneyClose`. Phase 5C found `advanceRepaid` was the one total left on the looser global bound (`groupFundLoanTotalsOk`: `advanceRepaid <= advanced`, both `>= 0`) — the same standard a fund's own per-bucket totals use. A DIAGNOSTIC test proved a forged `advanceRepaid` increment (far larger than its event's real amount) was accepted.

Phase 5D added one clause to `groupFundLoanMoneyUpdate`, reusing the already-existing (previously unused) helper `groupFundLoanAdvanceRepaidDelta(ev)`:

```
&& goalMoneyClose(d.totals.get('advanceRepaid', 0) - r.totals.get('advanceRepaid', 0),
     groupFundLoanAdvanceRepaidDelta(ev))
```

placed after the existing `disbursedPrincipal` check, before the `(r.status == 'active' || ...)` clause. No new function, no new document read — same shape as the existing exact checks.

## 2. Rule-expression budget — measured per operation

The full targeted test file (`firestore/groupFundLoans.rules.test.ts`, 41 tests) was run against the real Firestore rules emulator **with the new clause in place**, covering every operation task 3 names:

| Operation | Result with the new clause | Notes |
|---|---|---|
| Loan creation | not re-tested in isolation (unaffected code path) | — |
| **Disbursement** | **FAILED** | 3 tests: raises held/disbursedPrincipal, refuses over-principal/second disbursement, undo-then-redisburse — all over budget |
| Disbursement on a closed loan | **FAILED** | over budget |
| Repayment (ordinary) | passed | unaffected — `advanceRepaid` delta is 0 for a plain repayment event, but the extra clause's own evaluation cost still counts against the budget on other shapes |
| Repayment with an organiser advance | passed (already over budget before this phase, unchanged) | still correctly refused via ordinary path (trusted-backend route), per Phase 3A.3/5C |
| Reversal of a repayment carrying an advance | passed (already over budget before this phase, unchanged) | same, unaffected by this clause |
| **Advance reimbursement itself** | **FAILED** | the legitimate, full reimbursement write (Phase 5C's own positive test) now failed — the exact check pushed the one write it exists to protect over budget |
| **Closure** | **FAILED** | "closes a fully repaid loan and clears the fund's pointer" — over budget |
| **Reopening** | **FAILED** | all 3 reopen tests (reason/approval required, forged approver rejected, history append) — over budget |
| **Allocation changes** | passed | unaffected |
| **Corrections on a closed loan** | **FAILED** | all 3 tests (refused-by-budget diagnostic, principal-change refusal, companion-pairing check) — over budget |
| **Concurrency (stale version)** | **FAILED** | over budget |
| Account entry regression | **FAILED** | over budget |

**Result: 16 of 41 tests failed**, across disbursement, closing/reopening, corrections, concurrency, the account-activity regression test, and — critically — the legitimate advance-reimbursement write itself. This mirrors exactly what Phase 3A.3 found when it tried the analogous exact check for `advanced`: CEL counts every sub-expression evaluated, read or not, against the shared budget, and this write-validating function is already called from a large shared rule surface, so one more clause's cost compounds across every call site, not just the few the brief was aiming at.

## 3. Decision: reverted, per explicit instruction

The user's brief stated verbatim: *"If the proposed validation breaks any legitimate operation due to expression limits, revert that change and document the limitation and alternatives. Do not force a workaround."* Sixteen legitimate operations broke, including the write the check was meant to protect. The change was reverted in full:

- `firestore.rules`: the new `goalMoneyClose` clause removed; the explanatory comment block above `groupFundLoanMoneyUpdate` restored to describe the current, real state (`advanced` and `advanceRepaid` both remain on the global-bound standard), with a note that Phase 5D tried and reverted the exact check, citing this document.
- `firestore/groupFundLoans.rules.test.ts`: the test that had been flipped to `assertFails` (expecting the forged mismatch to be rejected) was restored to its original DIAGNOSTIC shape (`assertSucceeds`, proving the gap still exists) — renamed to note Phase 5D's attempt and revert. A second new DIAGNOSTIC test was added for a different forged shape (event and loan total disagreeing by a smaller, still-plausible amount), also `assertSucceeds`, for the same reason.

**Kept from this phase** (genuinely new coverage, independent of the reverted rule change): a legitimate **partial** reimbursement test (`"accepts a legitimate partial reimbursement"`) — not previously exercised at the rules-emulator level; it passes under the restored (global-bound) rule and confirms partial reimbursements work correctly end-to-end (event shape, loan totals, `reconcileGroupLoan` zero-discrepancy).

## 4. Verification after revert

- `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts firestore/groupFundLoans.rules.test.ts"` — **40/41 passed, 1 skipped** (all green; the 1 skip is the pre-existing `"works while a different loan is active, and never touches it"` conditional skip, unrelated to this phase).
- `npm run test:rules` (full suite, all 43 rules files) — **780/781 passed, 1 skipped**, 0 failures. No regression anywhere else in the rules surface.
- Targeted unit tests (`groupFundWrites.test.ts`, `groupLoanMath.test.ts`, `groupFundMath.test.ts`, `groupFundModel.test.ts`, `groupFundMessages.test.ts`, `groupLoanAccounting.test.ts`, `groupLoanPrincipals.test.ts`, `groupLoanWrites.test.ts`) — **185/185 passed**.
- `npx tsc -p tsconfig.json --noEmit` — **clean, exit 0**.

## 5. Remaining limitation (unresolved, documented per the brief)

`loan.totals.advanceRepaid` is **not** cross-checked against its linked event's `amount` by Firestore rules on the ordinary client path. A forged write could increment `advanceRepaid` by an amount that disagrees with the `advance_repayment` event it claims to be based on, as long as the loose global bound (`advanceRepaid <= advanced`, both `>= 0`) still holds. This is the same evidentiary standard already accepted for a fund's own per-bucket totals (contributions, payouts), which are likewise reconciled only in aggregate (`held`), not per-bucket, against the rules.

**Why this is judged acceptable risk, not a live financial hole:**
- The **fund's own `heldByAccount`** (actual money movement) stays exact regardless — it's tied to the event's own `amount` via a separate, already-passing check, confirmed in Phase 5C's positive test and unaffected by anything in this phase.
- A drift here is a **loan-document-only** figure (`totals.advanceRepaid`, a UI-facing "amount repaid to organiser" display), not money leaving unaccounted.
- `reconcileGroupLoan` (the pure-function reconciliation layer, run in tests and available for ad hoc auditing) would still catch a mismatch between the loan's claimed total and the sum of its linked events — it's a detection path, just not a write-time rejection.

**Alternatives considered, not pursued this phase:**
1. **Move the check to the trusted backend.** Advance reimbursement currently has no forced trusted-backend route (unlike repayment-with-advance, its reversal, and corrections, which exceed the budget and are routed there structurally). Forcing advance reimbursement through the trusted backend too would let an Admin-SDK function enforce the exact match without any rule-budget cost — but this reroutes a currently-ordinary write into the Netlify trusted-backend path, a real architectural change outside this phase's "implement the rule change only if it fits" scope, and wasn't attempted.
2. **Shrink the shared rule surface** `groupFundLoanMoneyUpdate` calls into before adding the new clause (e.g., restructure to avoid re-evaluating the correction/companion branches on a non-correction write) — not attempted; risks the same kind of regression this phase's measurement exists to avoid, and changing the shape of an already-tuned, budget-sensitive function for a different reason than its existing comments describe was judged too risky to do speculatively.
3. **Accept a periodic reconciliation job** (server-side, reading `reconcileGroupLoan` over all loans) as the detection mechanism instead of a write-time rule — already structurally possible (the pure function exists and is tested), but building/scheduling such a job is new scope, not attempted this phase.

No code change is recommended as a direct follow-up without first deciding, with the user, whether option 1 (routing advance reimbursement through the trusted backend) is worth the architectural shift, since it's the only option that closes the gap without new rule-budget risk.

## 6. Scope confirmation

- Rules were **not weakened** anywhere else — the only rules change made was added and then fully reverted; `git diff firestore.rules` after this phase shows no net change versus Phase 5C's end state.
- No financial calculation or historical record was changed.
- No Supabase schema/migration touched.
- `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched.
- Nothing deployed; nothing committed; Docker/local services untouched.

**Stopping here per instruction — no further phase started, nothing committed.**
