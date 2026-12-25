# Group Loan, Phase 6D: Fix Stale Comment and Restore the Diagnostic Regression Test

**Follows:** `GROUP_LOAN_PHASE_6C_AUDIT.md` §8 (proposed implementation steps 1 and 2 only). No rule behavior changed, no application code touched, no historical data touched, no Supabase schema change, no deploy, no commit, `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched.

## 1. Changes made

- **`firestore.rules`**: corrected the stale, internally-contradictory comment directly above `groupFundLoanMoneyUpdate` (Phase 6C's Finding C) — **comment text only**, confirmed by `git diff` showing every changed line prefixed `//`.
- **`firestore/groupFundLoans.rules.test.ts`**: added one new test, `"DIAGNOSTIC: a forged advanceRepaid total, unrelated to the linked event's own amount, is still accepted (Phase 6C Finding A)"`, inside the existing `"repayment with an organiser advance..."` describe block — restoring active regression coverage for the gap Phase 6A's own cleanup had left untested (Phase 6C's Finding B).

## 2. The exact corrected comment

The opening of the "Evidentiary standard" comment above `groupFundLoanMoneyUpdate` now reads (quoted verbatim from `firestore.rules`):

```
// Evidentiary standard: only principalRepaid, interestPaid and
// disbursedPrincipal are tied exactly to the linked event (the first
// two drive `outstanding`, the loan's single most important number).
// `advanced` and `advanceRepaid` (the UI-facing "organiser advance
// owed" figure, docs/GROUP_LOAN_PHASE_5C.md §4) both stay on the
// looser global bound in groupFundLoanTotalsOk alone (`advanceRepaid
// <= advanced`, both >= 0, never tied to any event's own amount) — the
// same standard groupFundMoneyUpdate already uses for a fund's own
// per-bucket totals (contributions, payouts, ...), which are
// reconciled through the one aggregate `held` check, not individually.
// This is a known, accepted, unexploitable-cross-user limitation —
// see docs/GROUP_LOAN_PHASE_6C_AUDIT.md (Finding A) and the
// DIAGNOSTIC test `firestore/groupFundLoans.rules.test.ts` carries for
// it (Phase 6D, docs/GROUP_LOAN_PHASE_6D.md).
```

The rest of the block (the Phase 3A.3/5D "attempted and reverted" history, already correct) was left untouched.

**Before**, the opening sentence incorrectly said *"principalRepaid, interestPaid, disbursedPrincipal and (Phase 5D) advanceRepaid are all tied exactly to the linked event"* — flatly contradicted by the very same comment block's own later paragraph (and by the function body itself, which has no `advanceRepaid` check at all). That contradiction is now gone.

## 3. Diagnostic test scenario and result

**What was tried first, and why it didn't work:** the natural first attempt was to forge `totals.advanced`/`totals.advanceRepaid` increments riding on top of an *ordinary* (non-advance) repayment event — reusing the existing `advanceShapedRepaymentPlan()` pattern but without an `advanceAmount` on the event. This was investigated empirically with three throwaway control tests before settling on the final design:
- A plain ordinary repayment with no forged increments: **passed** (as expected — this is the write shape every other passing test in this file already uses).
- The identical write, but with `totals.advanced` forged to a value: **failed** on the rule-evaluation budget.
- The identical write, but with only `totals.advanceRepaid` touched (even set to `0`, a no-op value): **also failed** on the same budget ceiling.

This showed something not previously documented: **merely writing `advanced` or `advanceRepaid` for the first time on an otherwise-cheap, ordinary repayment write is itself enough to exceed the emulator's 1000-expression budget** — independent of the value written, and independent of whether the event is advance-shaped at all. The explanation is in `groupFundLoanTotalsOk`'s `optionalBoundedNumber(t, 'advanced')`/`optionalBoundedNumber(t, 'advanceRepaid')` checks: when the key is **absent**, the check short-circuits cheaply; when the key is **present** (even as `0`), the more expensive `boundedNumber(...)` sub-expression inside it actually has to evaluate — and that's enough, on top of an already near-the-ceiling repayment write, to tip it over.

**The design this led to**: the only write shape that has ever both (a) moved `totals.advanceRepaid` and (b) fit the ordinary-path rule-evaluation budget is the one `buildAdvanceReimbursement` (removed in Phase 6A) used to produce — a standalone `advance_repayment` event, carrying none of a repayment's principal/interest-split overhead. The restored test reconstructs that exact shape by hand (the same technique `advanceShapedRepaymentPlan()` already uses for its own, different, write shape), since the builder itself no longer exists:

1. `loan.totals.advanced` is seeded to `3000` via `env.withSecurityRulesDisabled`, simulating a loan that already has an organiser advance on record from before Phase 6A (this part is bypassing rules deliberately, exactly like the file's other "historical shape" fixtures — it is not itself under test).
2. A real `advance_repayment` event of `amount: 500` is committed, through the ordinary rules-governed path, together with:
   - the fund's own exact bookkeeping for that ₹500 (`totals.advancesRepaid`, `byPurpose.L1-loan.advancesRepaid`, `totals.held`, `byPurpose.L1-loan.held`, `heldByAccount.hdfc`, every one of them tied precisely to `eventAmount`), and
   - a **forged** `totals.advanceRepaid` increment of `3000` on the loan — six times the event's own amount, with nothing connecting the two numbers.
3. **Result: `assertSucceeds`** — the write is accepted. `loan.totals.advanceRepaid` ends up at `3000`; the event itself still correctly shows `amount: 500`; and the fund's `heldByAccount.hdfc` stays exactly tied to the real ₹500 (`10,000 − 500`), confirmed by assertion — demonstrating precisely the asymmetry Finding A describes: the fund side is exact, the loan's own `advanceRepaid` figure is not.

This restores, in a form that doesn't depend on any removed builder, the exact empirical proof Phase 6A's cleanup had deleted along with `buildAdvanceReimbursement`.

## 4. Targeted rules test results

`firestore/groupFundLoans.rules.test.ts` (emulator): **34/35 passed, 1 skipped** — up from the 33/34 baseline by exactly the one new test. The 1 skip is the pre-existing, documented, load-dependent conditional skip in the `"closing and reopening"` describe block (unrelated to this phase, unchanged).

## 5. Full rules suite results

`npm run test:rules` (all 43 files): **774/775 passed, 1 skipped** — up from the 773/774 baseline by exactly the one new test, confirming zero regression anywhere else in the rules surface.

## 6. Relevant unit test and TypeScript results

- Group Loan unit tests (13 files: `groupFundWrites`, `groupLoanMath`, `groupFundMath`, `groupFundModel`, `groupFundMessages`, `groupLoanAccounting`, `groupLoanPrincipals`, `groupLoanWrites`, `groupLoanAdvanceOpsCore`, `groupLoanAdvanceGuard`, `groupLoanNetWorth`, `groupLoanAdvanceRemote`, `netlify/functions/group-loan-advance-ops`): **223/223 passed**, unchanged from Phase 6C — expected, since no application code was touched this phase.
- `npx tsc -p tsconfig.json --noEmit`: **clean**.

## 7. Confirmation that no rule behaviour changed

`git diff --stat firestore.rules` shows a 19-insertion/6-deletion change entirely confined to the comment block above `groupFundLoanMoneyUpdate`; every changed line is a `//` comment line. No rule expression, function body, `match` block, or validation condition was touched. The full rules suite result (§5) is the empirical confirmation: every single test that passed before this phase still passes, with exactly one addition (the restored diagnostic) and zero removals or changed expectations elsewhere.

## 8. Remaining security limitations

Both of Phase 6C's findings about this specific gap are now addressed **as documentation and test coverage**, not as a rule change — per the brief's explicit instruction not to close the gap:

- **Finding C (stale comment)**: fixed. The comment above `groupFundLoanMoneyUpdate` now accurately states that `advanced`/`advanceRepaid` are on the global bound only, consistently throughout the block.
- **Finding B (missing regression test)**: fixed. The DIAGNOSTIC test restored in §3 now stands as an active, passing proof that the gap is real and unchanged, so a future accidental tightening (or further accidental loosening) of `groupFundLoanTotalsOk`/`groupFundLoanMoneyUpdate` would be caught by a test failure, not silently drift undetected again.
- **Finding A (the gap itself)**: **intentionally, explicitly left open**, per this phase's own strict boundary ("do not attempt to close the direct-write gap"). `totals.advanced`/`totals.advanceRepaid` remain validated only by `groupFundLoanTotalsOk`'s global bound, with no check tying either to the amount of the event that supposedly produced the change. This remains a self-only, unexploitable-cross-user gap (the writer already owns the document) with no live application caller able to reach it since Phase 6A/6B.
- **A new, narrowing detail surfaced by this phase's own investigation (§3)**: the gap is in practice *harder* to reach via an ordinary-shaped write than Phase 6C's audit implied — touching `advanced`/`advanceRepaid` at all on an otherwise-cheap repayment write is itself budget-prohibitive. The only write shape that can reach the gap at all on the ordinary client path is the narrow `advance_repayment`-event shape this phase's test reconstructs — which, per Finding A, still has no application builder left to produce it. This doesn't close the gap (a hand-crafted direct write using that exact shape still succeeds, as proven), but it further confirms the practical reachability is limited to a deliberately hand-constructed write, not any write an ordinary mistake or a broader forgery attempt would stumble into.

**Stopping here per instruction — no further rule change, nothing committed, no deploy, no new phase started.**
