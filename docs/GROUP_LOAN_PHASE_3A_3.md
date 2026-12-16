# Group Loan, Phase 3A.3: Organiser Advance Simplification & Firestore Rule-Budget Fix

**Follows:** `GROUP_LOAN_PHASE_3A_1.md`, `GROUP_LOAN_PHASE_3A_2.md`, `GROUP_LOAN_PHASE_2_2.md`. **Phase 3B has not started.**

## Summary of changes

1. **Organiser advances are no longer a separate event.** `buildLoanRepayment`'s `advance` input is now stored as `advanceAmount` on the repayment `payout` event itself. No `organiser_advance` event, no companion-event id scheme (`groupLoanAdvanceId`), no companion-event rules. The kind is removed from `GROUP_FUND_EVENT_KINDS` entirely — a repo-wide search confirmed no UI, navigation, server job, or production data ever used it (the feature never shipped), so there was no legacy data to stay read-compatible with.
2. **Reversing a repayment now reverses its advance in the same step**, because there is only one event to reverse. This closes a real, pre-existing gap: in the old two-event design, reversing the repayment's `target` event never touched its companion `organiser_advance` event, so the two totals could drift apart on an undo. `repaymentUndo` now also unwinds `totals.advanced`, with the same "can't undo an advance already paid back" guard the old separate-event undo had.
3. **A closed-loan correction that replaces a repayment which had an advance now correctly removes that advance too** (`correctedAdvanceAmount`, the same audit-copy pattern as `correctedPrincipalPart`/`correctedInterestPart`) — a gap that existed in the old design as well (nothing there handled this either) and is fixed here as a natural consequence of the single-event model.
4. **Firestore rules were updated** for the new representation and one real optimization was kept (reusing an existing kind-check instead of re-evaluating it). **One attempted optimization was tried, measured, and reverted** because it made things worse (see below).
5. **Section 3's investigation (correction rule-budget) produced no change** to the correction write path: it remains exactly as capable (and as limited) as it was in Phase 3A, confirmed by re-running its emulator tests unchanged. The investigation's real finding was that **the organiser-advance write path, even simplified to one event, still does not fit the emulator's rule-evaluation budget** — a new, more significant finding than what Section 3 asked about, reported in full below.

## Old versus new event representation

**Old (Phase 2.1–3A.2):**
```
events: [
  { id: "r1__adv", kind: "organiser_advance", amount: 3000, purposeId, loanId, accountId },
  { id: "r1", kind: "payout", amount: 10000, principalPart: 8800, interestPart: 1200, loanId },
]
loan.totals.advanced += 3000   // written by the builder directly
```
Reversing `"r1"` alone left `"r1__adv"` (and `loan.totals.advanced`) untouched.

**New (Phase 3A.3):**
```
events: [
  { id: "r1", kind: "payout", amount: 10000, principalPart: 8800, interestPart: 1200,
    advanceAmount: 3000, loanId },
]
loan.totals.advanced += 3000   // same write, same loanTotalsWrite() call, one event
```
Reversing `"r1"` moves `principalRepaid`, `interestPaid`, **and** `advanced` back, in the one derived reversal event (`rev_r1`), which copies `advanceAmount` from the target the same way it already copied `principalPart`/`interestPart`.

## Accounting example (unchanged meaning, new shape)
- Member contributions: ₹7,000 (two ordinary `contribution` events, unaffected by this phase).
- Actual bank repayment: ₹10,000 (`payout.amount`).
- Principal ₹8,000 / interest ₹2,000 → split fields unchanged.
- Organiser advance: ₹3,000 → now `payout.advanceAmount`, not a second event.
- Fund-level effect (`groupFundEventEffect`'s `payout` case, extended): `buckets.payouts += 10000`, `buckets.advances += 3000`, `heldDelta = -(10000 - 3000) = -7000` — identical net numbers to before; only the event ID count changed from two to one.
- Loan-level effect: `totals.principalRepaid += 8000`, `totals.interestPaid += 2000`, `totals.advanced += 3000` — written by the same `loanTotalsWrite` call that already handled principal/interest, now also handling the advance.
- No fabricated personal account credit or debit either way (unchanged from Phase 2.1): the bank debit (₹10,000, the one real `accountEntries` row) is the only balance change.

## Reversal behaviour
- `reversalOf` (the generic reversal-event builder used by every event kind) now copies `advanceAmount: target.advanceAmount` onto the derived reversal event, the same way it already copies `principalPart`/`interestPart`.
- `repaymentUndo` now reads `target.advanceAmount` and includes `-advance` in the same `loanTotalsWrite` call that undoes principal/interest — one loan-document update, not two.
- The existing "can't undo an advance that's already (partly) been paid back" guard (`advance_already_repaid`) is preserved exactly, just evaluated against the one event's own `advanceAmount` instead of a separate event's `amount`.
- `buildLoanRepaymentCorrection` (closed-loan corrections) now also unwinds the target's `advanceAmount` in full when the replacement is built (a correction's replacement never itself carries an advance, by its own type — `Omit<LoanRepaymentInput, "advance">`).

## Invariants preserved
- `advanceRepaid <= advanced` and both non-negative — unchanged, still enforced in `groupFundLoanTotalsOk` (`advance_repayment` is a separate, dedicated event kind, untouched by this phase).
- `outstanding (owed) = max(0, advanced − advanceRepaid)` — unchanged; `groupLoanAdvanceOwed`/`totalGroupLoanAdvancesOwed` (the net-worth "Owed to you by group funds" line) read `loan.totals` directly and don't care how those totals were produced, so **no net-worth code changed**; the existing `groupLoanNetWorth.test.ts` suite (10 tests) still passes unmodified.
- An advance can never exceed its own repayment's amount, enforced at the **event** level (`boundedNonNeg(d.advanceAmount) && d.advanceAmount <= d.amount + 0.005`, folded into the existing split-pairing clause in `groupFundEventWellFormed`).
- Idempotency, offline/retry safety, and append-only history are all unaffected — this phase only changes which fields one already-idempotent event carries, not the commit/outbox/retry architecture.

## Firestore security rule changes
- `groupFundEventKinds()`: `organiser_advance` removed.
- `groupFundEntrySources()`: unaffected (the kind never had its own entry source).
- `groupFundHeldDelta`: the payout-amount formula now also subtracts `advanceAmount` and adds back `correctedAdvanceAmount` (mirroring the existing `correctedPrincipalPart`/`correctedInterestPart` handling).
- `groupFundEventWellFormed`: `advanceAmount`/`correctedAdvanceAmount` added to the allowed-keys list; `advanceAmount`'s bound is **folded into the existing principal/interest split-pairing clause** (reusing its "is this a payout or a payout's reversal" check rather than re-evaluating it) — the one optimization that measurably helped, saving a duplicate kind check; a cheap top-level pairing guard (`advanceAmount` present ⇒ `principalPart` present) closes the gap that folding would otherwise open.
- `groupFundEventLinked`: the `organiser_advance` companion branch (and its dedicated `groupFundAdvanceCompanion` function) is **removed entirely** — a repayment with an advance is one event now, so it never needed a companion link.
- `groupFundAdvanceHeldDelta` (fund level) and `groupFundLoanAdvanceCompanionAmount` (loan level): **removed** — both existed only to read a companion `organiser_advance` event, which no longer exists.
- `groupFundCorrectionCompanion`: extended to also tie a correction's `correctedAdvanceAmount` to its companion reversal's real `advanceAmount`, the same proof pattern already used for the principal/interest split.
- `groupFundReversalMatches`: extended to require a reversal's `advanceAmount` match its target's exactly, when the target has one.
- `groupFundLoanAdvancedDelta`: **attempted and reverted** (see below) — `advanced` is validated the same way `advanceRepaid` already was, via the global bound in `groupFundLoanTotalsOk`, not an exact per-event delta.

### The one optimization that was tried and reverted
An exact per-write check (`goalMoneyClose(d.totals.get('advanced', 0) - r.totals.get('advanced', 0), groupFundLoanAdvancedDelta(ev))`) was added to `groupFundLoanMoneyUpdate`, reasoning it should be "free" — `ev` is already fetched for the principal/interest checks, so reading one more field costs no new document read. **This reasoning was wrong.** Measured against the full emulator suite, it pushed **every** loan write that touches `lastEventId` — plain disbursements, plain repayments, closures, the concurrency test — over the 1000-expression ceiling, not just advance-carrying ones (16 of 65 tests in `groupFundLoans.rules.test.ts` failed). CEL counts every sub-expression it evaluates, read or not; "no extra read" does not mean "free." It was reverted in full. `advanced` stays on the same looser, global-bound standard `advanceRepaid` already used.

## Correction batch rule-budget: measurements and test results

Re-ran the existing correction-case tests in `firestore/groupFundLoans.rules.test.ts` unchanged after this phase's other edits:
- The main "is currently refused by the emulator's rule-evaluation budget, not accepted" test: **still refused, same as Phase 3A** — confirmed by the passing test (it asserts `assertFails`).
- The "works while a different loan is active" test: **still `it.skip`**, same reason.
- The other correction tests (refuses a principal change, companion-required atomicity checks): **still pass**, unaffected.

**No rule change in this phase touched the correction case's own cost directly** (the one real optimization — reusing the split-pairing kind check — benefits the *advance* case's budget, and the correction case doesn't go through that branch for its own reversal/new-payout pair in a way that changes its measured total). The correction case's status is unchanged from Phase 3A: **known, documented, not resolved, not worsened.**

## The organiser-advance write path: new finding

Section 3 of this phase's brief asked for the correction case's budget to be measured after the advance simplification, anticipating the simplification itself would likely "just work." It does not, and this needed its own investigation:

- **A plain repayment with an organiser advance — now a single event — still exceeds the emulator's 1000-expression rule-evaluation budget.** Confirmed by running the actual write (not reasoning about it): `assertFails(commit(...))` on exactly this write passes (i.e., the commit is genuinely refused).
- **Reversing a repayment-with-advance (on state seeded directly, bypassing the create-path limitation) is also refused**, confirmed the same way.
- Several safe optimizations were tried and measured:
  1. Folding the advance's bound check into the existing split-pairing clause (reusing its kind check) — a real, kept saving, but not enough on its own.
  2. Dropping the `advanceAmount <= amount` upper-bound comparison entirely (leaving only `boundedNonNeg`) — **measured identical** (still refused) — reverted, since it gave up a real financial guard for zero benefit.
  3. Moving "advance ≤ repayment" to a cheap, always-evaluated aggregate loan-level invariant (`advanced <= principalRepaid + interestPaid`) instead of a per-event branch — **measured worse**: because it runs on every loan write unconditionally, it reintroduced the same universal regression as the reverted exact-check (16/65 tests failed) — reverted.
  4. Removing the `correctedAdvanceAmount` field from the schema entirely (fewer allowed keys) — **measured identical** (still refused) — reverted (kept, since removing it provided no benefit and would have left closed-loan correction-of-an-advance silently unvalidated).
- None of these changed the outcome for the one write that matters: a repayment event that actually carries a non-zero `advanceAmount` is refused, every time, regardless of which of these forms its validation takes.

**This points to the same conclusion Phase 3A.1 reached for corrections, now also true for advances**: a few specific document shapes in this rules file sit close enough to the ceiling that essentially *any* additional conditionally-evaluated branch — however cheap — tips them over, and the cost is not concentrated in one obviously-prunable place.

### Current status of the three money-moving write paths
| Write | Status |
|---|---|
| Plain repayment (no advance) | Deployable — passes, unaffected by this phase |
| Disbursement | Deployable — passes (Phase 3A.2) |
| **Repayment with an organiser advance** | **Not deployable** — refused by the rule-evaluation budget, confirmed empirically, even as one event |
| **Reversal of a repayment with an advance** | **Not deployable** — same reason |
| Closed-loan repayment correction | **Not deployable** — unchanged from Phase 3A |

**The organiser-advance write path must stay disabled in the app.** No UI/caller should invoke `buildLoanRepayment` with a non-zero `advance` against production until this is resolved. This is a stronger statement than Phase 3A's, where only corrections were blocked.

## Files changed
| File | Change |
|---|---|
| `shared/types/groupFund.ts` | `organiser_advance` removed from `GROUP_FUND_EVENT_KINDS`/`GROUP_FUND_LOAN_EVENT_KINDS`; `GroupFundEvent.advanceAmount` added |
| `shared/types/groupFundLoan.ts` | `GroupLoanRepaymentFields.advanceAmount` added |
| `shared/utils/groupFundMath.ts` | `baseEffect`'s `payout` case folds `advanceAmount` into the held/bucket delta; `organiser_advance` case removed; `EffectInput` extended |
| `shared/utils/groupFundWrites.ts` | `buildLoanRepayment` rewritten (no companion event; `fundAfterAdvanceCredit` replaces the old virtual-event trick); `payoutParts`'s loan-fields type extended; `reversalOf` copies `advanceAmount`; `repaymentUndo` unwinds it with the existing guard; `buildLoanRepaymentCorrection` unwinds a replaced repayment's advance via `correctedAdvanceAmount`-equivalent logic (`loanTotalsWrite`'s new `advance` parameter); `groupLoanAdvanceId`/`isLoanFundingKind`'s `organiser_advance` branch removed |
| `shared/utils/groupLoanMath.ts` | `loanMovements`/`validParts` extended to track and validate `advance`; `rebuildGroupLoanTotals` rebuilds `advanced` from repayments directly; `rebuildGroupLoanFundingTotals`/`GroupLoanFundingTotals` drop `advanced` (now handled by the former); `reconcileGroupLoan` updated accordingly |
| `shared/utils/groupFundMessages.ts` | `organiser_advance` label/case removed |
| `firestore.rules` | See "Firestore security rule changes" above |
| `firestore/groupFundLoans.rules.test.ts` | "repayment with an organiser advance" describe block rewritten for the single-event design; its "is accepted"/"undoes" tests converted to DIAGNOSTIC `assertFails` tests with state seeded directly (bypassing the create-path limitation) to still verify the application-layer math independently; the "bogus kind" contract test's forged kind changed from the removed `organiser_advance` to `advance_repayment` |
| `shared/utils/groupLoanAccounting.test.ts` | `disburse`/advance tests rewritten for one event; the "kinds are deployed" guard flipped to assert the removed kind is **not** in the deployed list |
| `shared/utils/groupLoanPrincipals.test.ts` | Two `buildLoanDisbursement` calls updated (unrelated `accountId` drop carried over from 3A.2 cleanup, confirmed already applied) |
| `docs/GROUP_LOAN_PHASE_3A_3.md` | **New**, this document |

No change to Supabase, UI, navigation, loan calculations (`projectGroupLoan`/schedule math), or any unrelated Group Fund functionality.

## Tests executed and exact results
| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanPrincipals.test.ts shared/utils/groupFundModel.rules.contract.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupLoanNetWorth.test.ts shared/utils/groupFund shared/utils/groupLoan shared/utils/groupFunds.qa.test.ts services/groupFunds lib/groupFundReads.test.ts shared/utils/netWorth.test.ts` | **20 files, 282 passed** |
| `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts"` (full suite, all 43 files) | **43 files passed, 774 passed, 1 skipped (775)** |
| `npx tsc -p tsconfig.json --noEmit` | **exit 0**, no errors |
| `npx vitest run` (full repository suite) | **689 files passed, 9,577 passed, 0 failed** |

No test was skipped to make this report look better than it is: the 1 skip is the pre-existing, already-documented Phase 3A correction-budget skip, unchanged. The 2 new "DIAGNOSTIC" tests in the advance describe block are explicit `assertFails` assertions, not silently-passing placeholders — they fail loudly (as a suite failure) if the budget situation ever improves and the write starts being *accepted*, which is exactly the signal that should prompt re-enabling the path.

## Remaining limitations
1. **The organiser-advance write path (create and reversal) is not deployable**, per the new finding above. This is the most significant limitation of this phase and is more serious than anticipated.
2. **The closed-loan correction write path remains not deployable**, unchanged from Phase 3A. Section 3's investigation did not find a safe fix for it in this phase, and none was attempted beyond confirming its status is unchanged.
3. **No Supabase, UI, or navigation work was done** (explicitly out of scope).
4. Advance totals (`advanced`) are validated only by the same global bound `advanceRepaid` already was (non-negative, `advanceRepaid <= advanced`) — not by an exact per-event delta, for the same budget reason disbursement's exactness couldn't be extended to it either in corrections.

## Explicit recommendation for the next phase
Given that **two of the three new write paths added across Phases 3A–3A.3 (organiser advance, closed-loan correction) are both still blocked by the same root cause**, the next phase should treat the Firestore rule-evaluation budget itself as the primary problem, not a per-feature side quest:
- **Do not attempt further incremental rule-expression trims.** This phase tried five distinct, independently-reasoned optimizations across two different write paths; none closed the gap, and two of them (the exact per-write check, the aggregate check) measurably made things *worse* when they seemed "obviously cheap." This is a strong signal that the remaining headroom in the current rules file, for these specific multi-document write shapes, is effectively zero — not a few-expression tuning problem.
- **Revisit the architecture-level options `GROUP_LOAN_PHASE_3A_1.md` already laid out** (trusted server-side write for these two specific operations via the Admin SDK, which bypasses the rules budget entirely; or an explicit, recoverable, UI-surfaced "pending" two-stage write) rather than trying to fit everything through client-side rules. That investigation's trade-off analysis stands unchanged and is now more clearly the load-bearing decision, since the "just collapse it to one event" hope (this phase's starting premise) has been tested and did not hold.
- **Before choosing an architecture**, get explicit approval on which of those trade-offs (and which write path(s) to prioritize) given this phase confirms the scope is now two write paths, not one.

**Stopping here, as instructed. Not starting Phase 3B. Waiting for review.**
