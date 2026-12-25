# Group Loan, Phase 6C: Firestore Rules and Historical Data Compatibility Audit

**Audit only.** No `firestore.rules` change, no application code change, no historical data touched, no Supabase schema change, no deploy, no commit. Follows `GROUP_LOAN_PHASE_5F.md` (the business-scope audit that triggered the retirement), `GROUP_LOAN_PHASE_6A.md` (retired the write builders), and `GROUP_LOAN_PHASE_6B.md` (retired the trusted-backend `repay_with_advance` mode).

## 1. Executive summary

`firestore.rules` was never touched by Phase 6A or 6B, by explicit instruction in both — this audit confirms that was the right call and nothing there is broken. Every ordinary Group Loan operation (creation, disbursement, dues, ordinary repayment, `correct_repayment`, closure, reopening, allocation changes) still passes its existing rules tests unchanged. Historical advance-carrying documents remain fully readable and reversible.

Two real findings came out of this audit, neither a regression from 6A/6B and neither exploitable cross-user, but both worth a future phase's attention:

1. **A stale, internally-contradictory comment** in `groupFundLoanMoneyUpdate`'s doc block claims `advanceRepaid` is "tied exactly to the linked event" while the very same comment, two paragraphs later, correctly says that check was tried and reverted — and the actual code has no such check. This is a documentation defect, not a rules defect, but it could mislead a future reader into believing a protection exists that doesn't.
2. **A direct-write gap, pre-existing since Phase 3A.3/5D, unrelated to 6A/6B**: `firestore.rules` still structurally *accepts* `advanceAmount`/`advance_repayment`/`advanced`/`advanceRepaid` on a hand-crafted, properly-linked write (bypassing every application builder) — because the rules never prevented this; they only ever bounded `advanced`/`advanceRepaid` globally, never tied them to a specific event. Phase 6A's own retirement removed the *application's* ability to produce such a write; it did not and could not change what the *rules* themselves would accept from a different writer. This is unexploitable cross-user (it only lets an owner tamper with their own document) and was already true before any Phase 6 work — but the one pair of DIAGNOSTIC tests that used to prove it empirically was deleted as collateral cleanup in Phase 6A, leaving this limitation undocumented-by-test today.

No historical compatibility problem was found. No ordinary operation regressed. No rule change is recommended for this phase — only for a carefully-scoped, separately-tested future phase (§8).

## 2. Remaining advance-related rule inventory

Every rule function in `firestore.rules` that still mentions `advanceAmount`, `advanced`, `advanceRepaid`, `advance_repayment`, or the fund-level `advances`/`advancesRepaid`:

| Function | Line(s) | What it does | Still needed? |
|---|---|---|---|
| `groupFundEventKinds()` | 804–813 | Lists `'advance_repayment'` as a valid event kind | **Yes** — a historical event of this kind must remain a legal, readable document shape; also needed so its *reversal* (`reversedKind: 'advance_repayment'`) validates |
| `groupFundTotalsOk(t)` | 828–849 | Fund-level `advances`/`advancesRepaid` optional fields, bounded, folded into the aggregate `held` reconciliation | **Yes** — any fund that ever had one still needs its stored totals to validate on every future write |
| `groupFundCreate()` | 877–891 | A **new** fund must start with `advances`/`advancesRepaid` at exactly 0 | **Yes** — correctly still prevents a brand-new fund from being created with a nonzero advance bucket |
| `groupFundHeldDelta(ev)` | 894–917 | Subtracts `ev.get('advanceAmount', 0)` from a payout's held draw; treats `advance_repayment` as its own held-reducing kind | **Yes** — needed to correctly replay a historical advance-carrying payout or a historical reimbursement event's effect on `held` |
| `groupFundEventWellFormed(eventId)` | 977–1070 | Allows `advanceAmount`/`correctedAdvanceAmount` as optional event fields; bounds `advanceAmount <= amount`; requires it to ride only with a real principal/interest split; allows `advance_repayment` in the reversal's `reversedKind` whitelist | **Partially** — the *shape* validation is still needed for historical events and their reversals; the fact that it still accepts a **new** `advanceAmount`/`advance_repayment` write is the direct-write gap in §4 |
| `groupFundReversalMatches(d)` | 1131–1150 | A reversal must copy the target's exact `advanceAmount` if the target had one | **Yes** — this is the rule that makes reversing a historical advance-carrying event safe; removing it would be a real regression |
| `groupFundCorrectionCompanion(eventId, d, linkedId)` | 1113–1128 | Ties a correction's new payout's `advanceAmount`-undo copy to its companion reversal's `correctedAdvanceAmount` | **Yes** — needed for `correct_repayment` to keep working on an advance-carrying historical repayment |
| `groupFundLoanTotalsOk(d)` | 1181–1204 | Loan-level `advanced`/`advanceRepaid` optional fields, each bounded `>= 0`, `advanceRepaid <= advanced` (global bound only — see §4) | **Yes** — any loan that ever had one still needs its stored totals to validate on every future write |
| `groupFundLoanCreate(loanId)` | 1251–1267 | A **new** loan must start with no `disbursedPrincipal`/`advanced`/`advanceRepaid` keys at all | **Yes** — correctly still prevents a brand-new loan from starting with a nonzero advance total |
| `groupFundLoanAdvanceRepaidDelta(ev)` | 1319–1321 | Computes `advance_repayment`'s signed contribution — **defined but not called from `groupFundLoanMoneyUpdate`** (Phase 5D reverted the one call site that used it) | **Dead code, but harmless** — see §4; safe to leave, since removing a pure, uncalled helper function has zero behavioral effect, but flagged for the future phase's cleanup list |
| `groupFundLoanMoneyUpdate(loanId, d, r, changed)` | 1390–1406 | The actual per-write validation. Ties `principalRepaid`/`interestPaid`/`disbursedPrincipal` exactly to the linked event. **Does not** tie `advanced` or `advanceRepaid` to anything — they ride only on `groupFundLoanTotalsOk`'s global bound | **Yes, structurally required as-is** — but see the comment-defect finding in §1/§4 |

## 3. Historical compatibility findings

- **Reading**: `match /groupFundEvents/{eventId}` and `match /groupFundLoans/{loanId}` both allow unconditional `read: if isOwner(uid)` — a historical document carrying `advanceAmount`/`advanced`/`advanceRepaid` is exactly as readable as any other, unaffected by 6A/6B (neither phase touched read rules, and rules don't distinguish app-written vs. historical data).
- **Reversing a historical advance-carrying repayment**: still works, end-to-end. `firestore/groupFundLoans.rules.test.ts`'s `"DIAGNOSTIC: reversing it is also refused by the emulator's rule-evaluation budget"` test (still present, now hand-fabricating the historical shape since Phase 6A removed the builder parameter that used to create it) confirms the **rule itself** hasn't changed its verdict — a reversal of an advance-carrying repayment still exceeds the rule-evaluation budget on the ordinary client path exactly as it did before, meaning it must still go through the trusted backend's `reverse_repayment` mode, which Phase 6B explicitly preserved. `shared/utils/groupLoanAdvanceOpsCore.test.ts`'s own `"undoes the repayment and its advance together on the loan's own totals"` test confirms that mode still functions correctly against a hand-fabricated historical event.
- **Correcting a historical advance-carrying repayment**: still works. `correct_repayment` is untouched by 6A or 6B (confirmed in both phases' own reports by diff review), and `groupFundCorrectionCompanion`'s `advanceAmount`-tying check is unmodified.
- **No rule rejects a legitimate historical operation**: every existing rules test that exercises a historical-shaped advance write (disbursement, repayment, reversal, correction, closing, reopening) still passes (33/34, 1 pre-existing conditional skip unrelated to advances — see §5).

## 4. Direct-write security findings

For each finding: the exact rule, the operation, reachability, historical-compatibility impact, and the evidence.

### Finding A — `advanced`/`advanceRepaid` are not tied to any event, by design, unchanged since Phase 3A.3/5D
- **Rule**: `groupFundLoanTotalsOk` (global bound: both `>= 0`, `advanceRepaid <= advanced`) vs. the complete absence of any `goalMoneyClose` check for either field in `groupFundLoanMoneyUpdate`.
- **Operation affected**: any write that touches a loan's `lastEventId` (so, any ordinary repayment, disbursement, or reversal/correction write) could, in principle, also carry an arbitrary `totals.advanced`/`totals.advanceRepaid` delta, so long as the result still satisfies the loose global bound.
- **Reachable through current application code?** **No.** Every application-side builder that could have produced a mismatched `advanced`/`advanceRepaid` delta (`buildLoanRepayment`'s old `advance` input, `buildAdvanceReimbursement`) was removed in Phase 6A. The trusted backend's only mode that ever touched `advanced` (`repay_with_advance`) was removed in Phase 6B. No UI, hook, or server function left in this repository can construct such a write today.
- **Reachable at all?** **Yes, by a hand-crafted direct Firestore write** using the Admin-bypassing client SDK with a legitimately-authenticated token for the **same account** — i.e., a user (or a compromised client) could write a correctly-linked, correctly-versioned loan update that forges `totals.advanced`/`advanceRepaid` to any self-consistent value. This is **not new** — it is the exact, already-documented Phase 3A.3/5C/5D limitation, confirmed unchanged by reading the current rule code (§2 table) side by side with `docs/GROUP_LOAN_PHASE_5D.md`'s own description of the reverted check.
- **Affects historical compatibility or permits new "retired" behaviour?** It does not affect historical compatibility (nothing here was tightened or loosened). It does, in principle, still let a forged write produce a *new* document state that **looks like** the retired advance mechanic happened (a nonzero `advanced`/`advanceRepaid` on an otherwise-ordinary loan) — but only via a hand-written, non-app write; nothing in the actual application surfaces or acts on such a forgery, so there is no live feature this re-enables.
- **Blast radius**: self-only. The forging party already owns the document (Firestore's `isOwner(uid)` check is satisfied trivially by the account itself); no cross-user boundary is crossed. The one place this could mislead someone **other** than the writer is the Group Fund's other members, who might see an organiser's self-reported "advance owed" figure and trust it — the same social-trust caveat Phase 5C originally flagged, now simply harder to reach (since the legitimate UI path is gone) but not impossible.
- **Evidence**: direct source inspection (§2 table); confirmed by the absence of any `groupFundLoanAdvancedDelta`-style function (searched, found none) and by `groupFundLoanAdvanceRepaidDelta`'s definition existing but never being called (grep confirms its only reference is its own `function` declaration at line 1319 — `groupFundLoanMoneyUpdate` does not call it).

### Finding B — the DIAGNOSTIC test that used to *prove* Finding A was deleted in Phase 6A, as collateral cleanup
- **What happened**: Phase 6A's own report (§2, "Test files updated") describes removing the entire `"organiser advance reimbursement (Phase 5C)"` describe block from `firestore/groupFundLoans.rules.test.ts`, explicitly including "both DIAGNOSTIC tests of the already-known, already-reverted Phase 5D rule-budget limitation." Those were the tests that empirically demonstrated Finding A by constructing a forged `advanceRepaid` increment via `buildAdvanceReimbursement` and asserting it was `assertSucceeds`-accepted.
- **Why this matters**: the *limitation itself* (Finding A) is completely unchanged — only the **test that proved it** is gone, because it depended on a now-removed builder (`buildAdvanceReimbursement`) to construct its forged write. The remaining "historical shape" DIAGNOSTIC tests (kept in the `"repayment with an organiser advance..."` describe block) prove the **budget-exceeded** limitation (an advance-carrying repayment or its reversal still can't go through the ordinary client path), not the **unbounded-forgery** limitation (Finding A). These are two different, both-true facts about the same rule surface, and only one of them is still under active test regression protection.
- **Reachable through current application code?** N/A — this is a test-coverage finding, not a reachability finding.
- **Evidence**: `git` history / `docs/GROUP_LOAN_PHASE_6A.md`'s own "Test files updated" section states the removal explicitly; confirmed by grepping the current `firestore/groupFundLoans.rules.test.ts` for any `assertSucceeds` test involving a forged `advanceRepaid`/`advanced` value — none exists today.

### Finding C — stale, self-contradictory comment above `groupFundLoanMoneyUpdate`
- **Location**: `firestore.rules` lines 1333–1356 (the "Evidentiary standard" comment block directly above the function).
- **The contradiction**: the opening sentence (line 1334) states "disbursedPrincipal and (Phase 5D) advanceRepaid are all tied exactly to the linked event" — but the same comment block, 15 lines later (1349–1356), correctly explains that the Phase 5D attempt to add exactly that check "was reverted; `advanceRepaid` stays on the global-bound standard too." The function body (1390–1406) has no `advanceRepaid` check at all, confirming the **second** statement is the true one and the **first** is stale, left over from an incomplete edit during Phase 5D's own revert.
- **Why this matters**: not a security defect (the code's actual behavior is correct and intentional, per Phase 5D's own report) — but a misleading comment in the single most safety-sensitive file in this project is itself a real maintenance risk: a future engineer skimming the opening sentence, without reading the full block, could believe `advanceRepaid` is already protected and skip re-verifying Finding A before relying on it.
- **Recommendation**: a future phase should fix this one sentence (not the code) — purely a documentation correction, with no behavior change, so it could in principle be done with minimal risk even outside a dedicated "rules phase," though this audit still defers it to §8 since the brief asks for audit only.

## 5. Ordinary Group Loan regression results

Every category the brief listed, re-verified this phase by actually running the tests, not assumed from Phase 6A/6B's own reports:

| Operation | Verified by | Result |
|---|---|---|
| Loan creation and disbursement | `"loan creation"`, `"disbursement"` describe blocks | Pass |
| Member contributions and dues | Covered indirectly via fund-level opening/contribution tests in the same file and `groupFundMath`/`groupFundWrites` unit suites | Pass |
| Ordinary bank repayments and reversals | `"the frozen principals and schedule never change"`, account-entry regression tests, `actions.reverse`-equivalent builder tests | Pass |
| `correct_repayment` | `"corrections on a closed loan"` describe block (rules) + `groupLoanAdvanceOpsCore.test.ts`'s `"correct_repayment"` describe block (core) + `netlify/functions/group-loan-advance-ops.test.ts` (server) | Pass |
| Loan closure and reopening | `"closing and reopening"` describe block | Pass (one pre-existing, documented, unrelated intermittent flake — see below) |
| Allocation changes | `"allocation changes"` describe block | Pass |

**One pre-existing, already-documented item, unrelated to this audit's scope**: the `"closing and reopening"` describe block carries a standing "KNOWN ISSUE" comment (dated to `docs/GROUP_LOAN_PHASE_3A.md`) about an intermittent "maximum of 1000 expressions" failure on the exact fund+loan+opening+repayment+close sequence, occasionally reproduced under full-suite parallel load. This is the reason the targeted file reports "1 skipped" rather than "34/34" — a pre-existing, environment-load-dependent conditional skip, not something this phase introduced or needs to resolve.

## 6. Recommended rule changes — none for this phase

Per the brief's own instruction, **no change is recommended for implementation now**. For a future phase, in priority order:

1. **(Low risk, no behavior change)** Fix the stale comment above `groupFundLoanMoneyUpdate` (Finding C) — pure documentation correction.
2. **(Needs new tests first, no rule change without them)** Restore test coverage for Finding A/B — a hand-fabricated-plan test (the same technique already used in the surviving "historical shape" DIAGNOSTIC tests) proving a forged, mismatched `advanced`/`advanceRepaid` value is **still** accepted today, so this known, accepted limitation has an active regression guard again, independent of whether anyone ever decides to close it.
3. **(Requires its own dedicated, carefully-tested phase — NOT a simple deletion)** Consider whether `groupFundEventWellFormed`'s continued acceptance of a **brand-new** `advanceAmount`/`advance_repayment` write (as opposed to merely tolerating a historical one on read/reversal/correction) should be narrowed now that no application code can legitimately produce one. This is explicitly **not** recommended to attempt without first writing the tests in item 2, because the same rule paths that would need tightening (`groupFundEventWellFormed`, `groupFundHeldDelta`, `groupFundReversalMatches`, `groupFundCorrectionCompanion`) are also the paths that must keep accepting a **historical** advance-carrying event's reversal/correction — distinguishing "a new forged advance" from "a legitimate historical reversal" inside CEL, without exceeding the already-tight rule-evaluation budget documented since Phase 3A.3, is a nontrivial design problem in its own right, not a one-line fix.
4. **(Cosmetic only, defer indefinitely)** `groupFundLoanAdvanceRepaidDelta` is dead code (defined, never called) — harmless to leave; removing it saves nothing except a few lines, and doing so is lower priority than items 1–3.

## 7. Test results and limitations

| Suite | Result |
|---|---|
| Group Loan unit tests (13 files: `groupFundWrites`, `groupLoanMath`, `groupFundMath`, `groupFundModel`, `groupFundMessages`, `groupLoanAccounting`, `groupLoanPrincipals`, `groupLoanWrites`, `groupLoanAdvanceOpsCore`, `groupLoanAdvanceGuard`, `groupLoanNetWorth`, `groupLoanAdvanceRemote`, `netlify/functions/group-loan-advance-ops`) | **223/223 passed** — re-run fresh this phase, unchanged from Phase 6B |
| `firestore/groupFundLoans.rules.test.ts` (targeted) | **33/34 passed, 1 skipped** — re-run fresh this phase, unchanged from Phase 6B; the 1 skip is the pre-existing, documented intermittent-load conditional skip (§5), not new |
| `npm run test:rules` (full, 43 files) | **773/774 passed, 1 skipped** |

**Full-suite run**: run fresh this phase for its own verification — confirmed **773/774 passed, 1 skipped, exit code 0**, an exact match to Phase 6B's immediately-prior run of the same suite. No difference, no investigation needed: this phase made zero changes to `firestore.rules` or any other production file, so an identical result was expected and is what the fresh run returned.

**Limitations of this audit**:
- This is a **source-level and test-level** audit, not a live-fire penetration test — Finding A's "reachable by a hand-crafted direct write" claim is based on reading the rule logic exhaustively (§2 table), not on actually attempting such a write against the emulator this phase (which would itself be a rules-surface validation step closer to item 2 in §6, deliberately deferred since the brief asks for audit only, no new tests to be added this phase beyond running the existing suites).
- The "intermittent flake" in §5 was not specifically reproduced or investigated this phase (it predates this work and is out of scope); it's noted only so its presence in the test output isn't mistaken for a new regression.

## 8. Proposed implementation steps for a future Phase 6D

1. Fix the stale comment (Finding C) — a one-line, zero-risk documentation correction to `firestore.rules`'s comment above `groupFundLoanMoneyUpdate`.
2. Write a new, hand-fabricated-plan rules test (modeled on the existing `advanceShapedRepaymentPlan()` helper already in `firestore/groupFundLoans.rules.test.ts`) that proves, with today's `firestore.rules` unchanged, a forged `advanced`/`advanceRepaid` value not tied to its event is still accepted — restoring active regression protection for Finding A/B before any further rules work is considered.
3. Only after step 2 lands and passes: explicitly decide, with the user, whether to attempt narrowing `groupFundEventWellFormed`'s acceptance of a brand-new `advanceAmount`/`advance_repayment` write, with a full measurement of the rule-evaluation budget impact across every existing Group Loan operation (the same methodology Phase 5D already used and documented) before any such change is made — and be fully prepared to revert if it breaks any legitimate historical reversal/correction, per this project's own standing instruction from that phase.
4. Decide separately whether to remove the dead `groupFundLoanAdvanceRepaidDelta` function — cosmetic, no urgency.

**Stopping here per instruction — audit only, no `firestore.rules` change, no application code change, nothing committed, no next phase started.**
