# Group Loan, Phase 5C: Security and Firestore Rules Verification

**Follows:** `GROUP_LOAN_PHASE_5A_AUDIT.md`, `GROUP_LOAN_PHASE_5B.md`. **Scope: security verification and targeted test improvements only.** `firestore.rules` itself was **not touched** — confirmed by `git diff --stat`: the only change in this phase is `firestore/groupFundLoans.rules.test.ts` (95 insertions, 0 deletions). No financial builder, Supabase file, or remote system was touched; nothing deployed; `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched; nothing committed.

## 1. Advance reimbursement rules — new positive test added

Before this phase, `firestore/groupFundLoans.rules.test.ts` had a negative test proving a **forged, standalone** `advance_repayment` event is rejected (`"loan event kinds"` describe block), but **no positive test proving `buildAdvanceReimbursement`'s own legitimate output is accepted**. This was a real gap — unlike disbursement, repayment, closing, and reopening, which all already had a positive accept test exercising the real rules.

**Added** (`describe("organiser advance reimbursement (Phase 5C)")`, 4 new tests, all passing against the real Firestore rules emulator):
1. **Accepts a legitimate reimbursement** — confirms the event is written with the correct shape (`kind: "advance_repayment"`, correct `amount`/`loanId`/`purposeId`), the loan's `totals.advanceRepaid` updates correctly, the fund's `heldByAccount` reflects exactly the reimbursed amount, and both `reconcileGroupFund`/`reconcileGroupLoan` report zero discrepancies against the full event history.
2. **Another user can't reimburse against this fund's loan** — ownership, confirmed refused.
3. **Refuses reimbursing more than is actually owed**, even with a forged `totals.advanceRepaid` increment.
4. **A diagnostic test, explained in §3 below**, confirming a specific, narrower finding about this same write.

## 2. Loan lifecycle security — verified by category

Every category the brief listed was traced against the **actual rules test file**, not assumed from a prior phase's description:

| Area | Verified by (existing, re-run clean this phase) |
|---|---|
| Loan creation and ownership | `"loan creation"` describe block — owner-only create, both principals/schedule/first-allocation stored correctly, a forged second active loan refused, another user can't read or create |
| Disbursement limits and duplicate disbursement | `"disbursement"` describe block — `loan_already_disbursed`, `exceeds_principal`, a forged held/account mismatch refused, reversal-then-redisbursement works, refused on a closed loan |
| Repayment and reversal | `"repayment with an organiser advance"` block (ordinary repayment math) plus `"disbursement"`'s own undo test; see §3 for the advance-specific budget finding |
| Close and reopen transitions | `"closing and reopening"` describe block — refuses closing with outstanding principal, closes and clears the fund's pointer, no money can move against a closed loan, a plain undo on a closed loan is refused |
| Mandatory reopen reason and append-only history | `"closing and reopening"` — `reason_required`/`approval_required`/`loan_active_exists`, a forged `reopenHistory.by` claiming another user approved it is refused, two sequential reopens both keep every earlier entry |
| Allocation changes and historical immutability | `"allocation changes"` and `"the frozen principals and schedule never change"` describe blocks — a rewrite of an earlier allocation hidden inside a legitimate-looking append is refused, a forged `approvedBy` is refused, the schedule/principals can never change via any write path |
| Advance reimbursement limits | New this phase, §1 above |
| Stale versions and duplicate submissions | `"concurrency"` describe block — a loan write built from a stale version is refused |

**All of the above re-run clean this phase** (see §5). None of this needed a new test — the gap was specifically and only the positive advance-reimbursement case (§1).

## 3. Firestore rule-evaluation budget — investigation and evidence

### What's already documented, re-confirmed as still true today

Three separate write shapes are **confirmed, by running the exact tests again this phase**, to still exceed the emulator's "maximum of 1000 expressions" rule-evaluation budget on the **ordinary client path**:
1. **A repayment carrying an organiser advance** (`"DIAGNOSTIC: measures whether this write fits the emulator's rule-evaluation budget"`, `repayment with an organiser advance` block) — `assertFails`, passing (i.e., correctly still refused).
2. **Reversing a repayment that carried an advance** (`"DIAGNOSTIC: reversing it is also refused..."`) — `assertFails`, passing.
3. **Any closed-loan repayment correction**, regardless of advance (`"is currently refused by the emulator's rule-evaluation budget, not accepted"`, `corrections on a closed loan` block) — `assertFails`, passing.

**These three results directly and concretely justify the trusted-backend architecture** (Phase 3A.4/3B.1 onward): `repay_with_advance`, `reverse_repayment` (for an advance-carrying repayment), and `correct_repayment` (unconditionally) all bypass this exact, still-real limitation by using the Admin SDK, which isn't subject to `firestore.rules` at all. This is not a historical justification being taken on faith — it is re-proven today, against current rules, by tests that still fail exactly as predicted.

### Root cause, traced to the exact rule function

`groupFundLoanMoneyUpdate` (`firestore.rules`, the function handling every write that links a new event via `lastEventId`) already documents, in its own extensive comment, exactly why: computing an exact net principal/interest delta for a closed-loan correction requires reading its companion reversal event (a second document read on top of an already multi-document batch — fund + loan + event(s) + account entries + account balance), and even a single additional conditional expression pushed the total over budget in testing (Phase 3A.3). The same function's comment also records that an exact `advanced` check (one more `goalMoneyClose` call, no extra document read) was tried and reverted because it pushed **every ordinary** disbursement/repayment write over budget too — not just advance or correction ones. **This is why `advanced`/`advanceRepaid` are checked only against a global bound, not an exact per-event delta** (see §4 — this phase's one confirmed limitation grows directly out of this same constraint).

### New evidence gathered this phase

- **Advance reimbursement itself (a simpler, standalone event — no account entry, no balance leg, no split-pairing logic) fits comfortably within the budget.** The new positive test (§1) passed cleanly across two separate full-file runs. This had never been directly tested before this phase.
- **Close and reopen, re-run twice from a cold emulator start, both passed cleanly (0 failures in 2/2 attempts)** — the "KNOWN ISSUE" comment in the test file (*"closing a loan reached via this exact... sequence intermittently fails... possibly specific to this emulator version"*) did **not** reproduce in this session's testing. This is reassuring for Phase 5B's newly-shipped "Close this loan"/"Reopen this loan" buttons, but **2 clean runs is not proof the intermittent failure can never recur** — it was explicitly documented as *intermittent*, and this investigation can't rule out an environment- or timing-dependent trigger with only two data points. Recommended: watch this in CI over time rather than treat it as fully resolved.

### Does any legitimate operation fail under the current rules?

**Yes, by design and already known**: the three ordinary-path operations in the first list above. **No newly-discovered case** of a legitimate operation failing was found — every other loan write (creation, disbursement, ordinary repayment, allocation change, close, reopen, advance reimbursement) was confirmed to pass.

### Recommendation

**No rule change is proposed.** The existing architecture (route the three budget-exceeding operations through the trusted backend, keep everything else on the ordinary client path) is already the correct, already-implemented answer, and continues to test as correct. Attempting to add the one more precise check this phase's own finding (§4) would call for has already been shown, by the exact same function's own documented history, to risk breaking *other*, currently-working writes — so it is reported as a recommendation for a future, carefully-measured phase, not attempted here.

## 4. Confirmed limitation (not a newly-introduced defect): `advanceRepaid` isn't tied to its own event

**Finding, demonstrated by a passing test** (`"DIAGNOSTIC: the loan's own advanceRepaid is not cross-checked against the linked event's amount"`, §1): a write can record an `advance_repayment` event of, say, ₹500, while incrementing `loan.totals.advanceRepaid` by ₹3,000 — a figure unrelated to the event's own declared amount — and the rules accept it, because `groupFundLoanMoneyUpdate` only holds `principalRepaid`, `interestPaid`, and `disbursedPrincipal` to an exact per-event delta (`goalMoneyClose`); `advanced`/`advanceRepaid` are left to the **global bound only** (non-negative, `advanceRepaid ≤ advanced`).

**This is not new, and not accidental** — it's the same looseness already applied, by deliberate design, to a Group Fund's own per-bucket totals (`contributions`, `payouts`, …), which are reconciled through the one aggregate `held` figure, not individually (confirmed: the **fund**'s own `heldByAccount`/`held` *are* tied exactly to the event's `amount` for this same write, per `groupFundHeldDelta`'s `advance_repayment` branch — so no money is ever actually misaccounted at the fund level; only the **loan document's own** `advanceRepaid` aggregate can drift from what its own linked event claims).

**Why it's still worth flagging rather than accepted silently**: `loan.totals.advanceRepaid` — specifically, "Organiser advance owed" — is a prominent, UI-facing figure (Phase 4E's display, now with a Phase 5B action built directly against it). A per-bucket figure like `contributions`/`payouts` drifting slightly from its own event history is comparatively low-stakes; an organiser relying on "advance owed" to decide whether they've been paid back is a more consequential use of a number that, today, isn't independently provable from its own event.

**Severity: Medium-Low.** Self-inflicted only (requires the account owner's own authenticated write to exploit against their own data — not a cross-user vulnerability); the fund's own money tracking stays exactly correct regardless; existing reconciliation (`reconcileGroupLoan`, already a pure, already-tested function) can detect the drift after the fact if ever run as an audit pass. Not escalated to High because nothing about cross-user security or the fund's actual held-money accounting is at risk — only this one document's own internal aggregate.

**Recommendation, not implemented**: a future, carefully isolated phase could add `goalMoneyClose(d.totals.get('advanceRepaid', 0) - r.totals.get('advanceRepaid', 0), groupFundLoanAdvanceRepaidDelta(ev))` to `groupFundLoanMoneyUpdate`, **and specifically re-measure every other loan write's rule-evaluation budget afterward** (disbursement, ordinary repayment, allocation change, close, reopen) before accepting it, given this exact function's own documented history of an equivalent-looking change pushing unrelated writes over budget. This phase does not attempt that change — per its own restriction ("only make minimal test or rule changes if justified by reproducible evidence... if a production rule change is necessary, explain the proposed change and its security impact before implementing it"), the explanation is given here and the change itself is left for explicit approval.

## 5. Files changed

| File | Change |
|---|---|
| `firestore/groupFundLoans.rules.test.ts` | +95 lines: one new `describe` block, 4 new tests, 1 new import (`buildAdvanceReimbursement`) |
| `docs/GROUP_LOAN_PHASE_5C.md` | **New**, this document |

`firestore.rules` itself: **unchanged**. No financial builder, hook, or screen: **unchanged**.

## 6. Test results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| Targeted file, twice (characterizing the documented flakiness) | `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts firestore/groupFundLoans.rules.test.ts"` (×2, before the new tests) | **34/35 passed, 1 skipped, exit 0 — both runs** |
| Targeted file, after adding the new tests (first attempt caught my own assertion bug, fixed, re-run clean) | same command | **38/39 passed, 1 skipped, exit 0** |
| Full Firestore rules-emulator suite | `npm run test:rules` | **43/43 files, 778/779 passed, 1 skipped, exit 0** (774 → 778, exactly the 4 new tests) |
| Relevant Group Loan unit test suites | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanPrincipals.test.ts shared/utils/groupLoanWrites.test.ts` | **8 files, 185/185 passed**, unchanged |
| Full repository Vitest suite | `npx vitest run` | **693/693 files, 9,639/9,639 passed**, unchanged from Phase 5B's own count (no unit test was added this phase) |

**One assertion bug in my own new test was caught and fixed before the final clean result**: the first version of the positive-reimbursement test expected `fund.heldByAccount.hdfc` to be `-3000` after the reimbursement; the correct expectation, worked through by hand against the exact sequence of opening/repayment/opening/reimbursement amounts in the fixture, is `0` (confirmed by the earlier `-3000` failure, then fixed and re-verified green). Stated here rather than silently corrected, per this project's own "never claim a check passed unless it ran" convention.

## 7. Confirmed vulnerabilities and limitations — summary

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | `loan.totals.advanceRepaid` isn't cross-checked against its own linked event's `amount` (unlike principal/interest/disbursed) | Medium-Low | Confirmed, demonstrated by a passing test; recommendation given, not implemented |
| 2 | Repayment-with-advance, its reversal, and any closed-loan correction all still exceed the rule-evaluation budget on the ordinary client path | N/A — already known, already architecturally handled | Re-confirmed unchanged; the trusted backend remains the correct, necessary answer |
| 3 | The documented intermittent close/reopen emulator flakiness did not reproduce in 2/2 fresh runs this phase | N/A — inconclusive by nature (intermittent) | Not resolved, not disproven; recommend watching in CI over time |

No cross-user ownership defect, no case of a legitimate operation being unexpectedly refused, and no case of historical data (schedule, allocations, reopen history, closed-loan totals) becoming mutable was found anywhere in this phase's verification.

## 8. Manual QA still required

None specific to this phase — it added no UI, no builder, and no rule change. The Phase 5B manual QA items (closing, reopening, advance reimbursement through the actual app UI) remain the relevant outstanding manual verification, unaffected by this phase's work.

**Stopping here, as instructed. Waiting for review.**
