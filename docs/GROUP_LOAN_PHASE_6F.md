# Group Loan, Phase 6F: Close New `advance_repayment` Event Creation

**Follows:** `GROUP_LOAN_PHASE_6E_FEASIBILITY.md` (implements Experiment 1 only, exactly as recommended — Experiments 2 and 3 explicitly not implemented, per that report's own measurements and this phase's strict boundaries). No application code, builder, or Supabase touched. Nothing committed, nothing deployed, no production data accessed, `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched.

## 1. Exact rules change

`firestore.rules`, `groupFundEventKinds()` — the top-level whitelist `d.kind in groupFundEventKinds()` checks every new event against:

**Before:**
```
return ['opening', 'contribution', 'payout', 'transfer_out', 'transfer_in',
        'account_move', 'reversal',
        'loan_disbursement', 'advance_repayment'];
```

**After:**
```
return ['opening', 'contribution', 'payout', 'transfer_out', 'transfer_in',
        'account_move', 'reversal',
        'loan_disbursement'];
```

`'advance_repayment'` is the only value removed. A new explanatory comment above the function cites this phase and `docs/GROUP_LOAN_PHASE_6E_FEASIBILITY.md` for the reasoning and measurements behind it.

**The separate `reversedKind` whitelist, inside `groupFundEventWellFormed` (a different, literal array, used only to validate what a *reversal* event may claim to undo), was explicitly left untouched** and still reads:
```
&& d.get('reversedKind', '') in ['opening', 'contribution', 'payout',
     'transfer_out', 'transfer_in', 'account_move',
     'loan_disbursement', 'advance_repayment']))
```
`'advance_repayment'` remains in this list — a reversal event (`kind == 'reversal'`, itself always permitted) referencing a historical `advance_repayment` event as its `reversedKind` continues to validate exactly as before.

## 2. Updated diagnostic test

`firestore/groupFundLoans.rules.test.ts`'s Phase 6D DIAGNOSTIC test was renamed and its expectation flipped. It now reads:

> `"rejects creating a brand new advance_repayment event outright, forged amount or not (Phase 6F closes Finding A's one reachable shape)"`

The write shape is **deliberately unchanged** from Phase 6D's version — the same hand-constructed `GroupFundWritePlan` (a new `kind: "advance_repayment"` event of `amount: 500`, with a forged `totals.advanceRepaid` increment of `3000` on the loan, and a `loan.totals.advanced` seeded to `3000` beforehand via `env.withSecurityRulesDisabled` to simulate a pre-Phase-6A historical state). Only the assertion changed: `assertSucceeds(commit(ownerDb(), p))` became `assertFails(commit(ownerDb(), p))`, with downstream assertions (which depended on the write having landed) removed since the write never lands. Keeping the exact same forged-amount shape, rather than simplifying to a "plain" advance_repayment event, is intentional — it proves the whole event *kind* is refused outright, before the forged amount is ever even considered, not merely that this particular suspicious-looking amount happens to be caught.

## 3. Historical compatibility verification

Verified, by running the real targeted test file (not a scratch copy) against the real, permanently-changed `firestore.rules`:

- **Historical reversal/correction describe blocks** (`"repayment with an organiser advance..."`'s other two DIAGNOSTIC tests, `"corrections on a closed loan"`, `"closing and reopening"`, `"account entry source and account activity (regression)"`) — all pass, unaffected. None of these ever create a brand-new `advance_repayment` event; they either exercise the (already budget-blocked, unrelated) advance-carrying-repayment path or operate on events of other kinds entirely.
- **`"loan event kinds (groupFundModel.rules.contract.test.ts keeps the base fund contract honest)"`** — the base contract test that specifically probes a forged, standalone event of a kind the builders never produce — still passes, confirming the general event-kind contract machinery is unaffected by this narrower, Group-Loan-specific whitelist edit.
- **Every other operation** (loan creation, disbursement, allocation changes, purpose transfers, concurrency) — all pass, unaffected, since none of them ever touch `'advance_repayment'` at all.

No historical compatibility regression of any kind was observed.

## 4. Targeted and full rules results

| Suite | Result |
|---|---|
| `firestore/groupFundLoans.rules.test.ts` (targeted) | **34/35 passed, 1 skipped** — identical in count to the Phase 6D baseline; the one DIAGNOSTIC test's expectation correctly flipped from `assertSucceeds` to `assertFails`, nothing else changed outcome |
| `npm run test:rules` (full, 43 files) | **774/775 passed, 1 skipped** — identical to the Phase 6D baseline exactly (same total test count; only the one targeted test's internal expectation changed, which the full-suite number doesn't distinguish from a pass either way since it now correctly passes under the new rule) |

## 5. Unit tests and TypeScript results

- Group Loan unit tests (13 files: `groupFundWrites`, `groupLoanMath`, `groupFundMath`, `groupFundModel`, `groupFundMessages`, `groupLoanAccounting`, `groupLoanPrincipals`, `groupLoanWrites`, `groupLoanAdvanceOpsCore`, `groupLoanAdvanceGuard`, `groupLoanNetWorth`, `groupLoanAdvanceRemote`, `netlify/functions/group-loan-advance-ops`): **223/223 passed**, unchanged — expected, since no application code was touched this phase.
- `npx tsc -p tsconfig.json --noEmit`: **clean**.

## 6. Confirmation that no other rule expressions changed

`git diff firestore.rules` shows exactly two hunks:
1. **This phase's own change**: a new explanatory comment block, plus **one actual code line changed** — the `return [...]` array in `groupFundEventKinds()`, with `'advance_repayment'` removed. Nothing else in this hunk is a rule expression; everything but the one array literal is a `//` comment.
2. **Phase 6D's own, separate, already-reported change** (the stale-comment fix above `groupFundLoanMoneyUpdate`, documented in `docs/GROUP_LOAN_PHASE_6D.md`) — pre-existing in the uncommitted working tree, untouched by this phase, comment-only, and unrelated to this phase's own edit.

No change was made to `groupFundLoanMoneyUpdate`, `groupFundLoanTotalsOk`, `groupFundReversalMatches`, `groupFundCorrectionCompanion`, the `reversedKind` whitelist, or any other function — confirmed by the diff containing no other hunks, and by the full-suite result (§4) showing zero change in behavior anywhere outside the one targeted test.

## 7. Remaining historical reversal limitation

This phase closes exactly the one gap it was scoped to close — creating a **brand-new** `advance_repayment` event, forged or otherwise, is no longer possible through any Firestore write, direct or application-originated.

**What remains, deliberately and explicitly unclosed, per Phase 6E's own recommendation and this phase's strict boundaries:** `totals.advanced`/`totals.advanceRepaid` are still not tied to their linked event's own amount when that event is a **reversal of a historical `advance_repayment` event that already exists from before Phase 6A/6F**. `groupFundLoanMoneyUpdate` was deliberately left completely untouched this phase — per Phase 6E's own measurement, adding any clause there at all, even one far cheaper than an exact amount-tie, broke 15 of 35 tests across disbursement, closing, reopening, corrections, and concurrency. This narrower residual gap:
- only applies to a loan that already carries a historical `advance_repayment` event (a fixed, non-growing set — and, per Phase 5F/6A's own finding, believed to be empty in production, since `GROUP_LOAN_ADVANCE_OPS_ENABLED` was never set),
- is self-only and unexploitable cross-user (the writer already owns the document being forged),
- and, per Phase 6E's own recommendation, would require a trusted backend to close fully, not a Firestore rules change — out of scope for this phase and not attempted.

**Stopping here per instruction — no further rule change, nothing committed, nothing deployed, no new phase started.**
