# Group Loan, Phase 6E: Firestore Rules Hardening Feasibility Investigation

**Audit/investigation only.** `firestore.rules` was temporarily edited against a byte-for-byte backup taken before any experiment (verified identical via `md5sum` after restoring) and a throwaway copy of the rules test file (`firestore/_tmp_phase6e_experiment.rules.test.ts`, never committed, deleted at the end). Both are confirmed fully reverted: `git diff --stat firestore.rules` after restoration shows only Phase 6D's own prior (already-reported) comment fix, and `git status` shows no trace of the scratch test file. No production code, builder, Supabase schema, or remote project was touched. Nothing committed, nothing deployed, `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched.

## 1. Current vulnerability and reachable write paths

Restating and sharpening Phase 6C's Finding A with this phase's own additional tracing: `groupFundLoanMoneyUpdate` ties `principalRepaid`/`interestPaid`/`disbursedPrincipal` exactly to their linked event, but has no equivalent tie for `totals.advanced`/`totals.advanceRepaid` — they are bounded only by `groupFundLoanTotalsOk`'s global check (`advanceRepaid <= advanced`, both `>= 0`). Four distinct rule surfaces currently accept a write that could exercise this gap:

| # | Rule / list | What it currently allows | Still reachable today? |
|---|---|---|---|
| A | `groupFundEventKinds()` (top-level creation whitelist) includes `'advance_repayment'` | Creating a brand-new, standalone `advance_repayment` event | **Yes, and cheap** — this is the one shape proven (Phase 6D) to fit the rule-evaluation budget on the ordinary client path |
| B | `groupFundEventWellFormed`'s `advanceAmount` clause on a fresh `kind == 'payout'` | A new repayment carrying a forged `advanceAmount` | **Structurally yes, but already unreachable in practice** — any repayment carrying `advanceAmount` has been proven, since Phase 3A.3 and re-confirmed in every phase since, to exceed the rule-evaluation budget regardless of forgery; this path is already closed by the pre-existing budget wall, not by intent |
| C | The `reversedKind` inline whitelist (separate from A) still includes `'advance_repayment'` | Reversing a **historical** `advance_repayment` event | **Yes — intentionally, and must stay** (historical compatibility) |
| D | `groupFundLoanTotalsOk`'s global bound, with no per-event tie | Once any event of kind A or C lands, the loan's own `advanced`/`advanceRepaid` delta can be set to any self-consistent value, unconnected to the event's real amount | **Yes, on both A and C** |

Row A is the practically significant one: it is cheap enough to actually succeed (confirmed by Phase 6D's restored DIAGNOSTIC test), has had no legitimate application caller since Phase 6A/6B, and is the only growing attack surface (every other row is either already budget-blocked or applies only to a fixed, non-growing set of historical events).

## 2. Historical compatibility requirements

Any restriction must preserve, unconditionally:
- **Reading** any existing document carrying `advanceAmount`/`advanced`/`advanceRepaid`/`advance_repayment` — unaffected by any rule change discussed here (read rules are unconditional `isOwner(uid)` and were never in scope).
- **Reversing** a historical advance-carrying repayment or a historical `advance_repayment` event — via `reversedKind`'s own, separate whitelist (row C above), and via `groupFundReversalMatches`'s exact-copy tie for `advanceAmount`. Confirmed via Phase 6D's own passing DIAGNOSTIC tests and this phase's own repeated full-suite runs.
- **Correcting** a closed loan's repayment that historically had `correctedAdvanceAmount` — via `groupFundCorrectionCompanion`'s tie, unaffected by anything in this investigation (corrections never set a fresh `advanceAmount`, only the audit-copy field).
- **The trusted backend's `reverse_repayment` mode** (Admin SDK, bypasses rules entirely) — unaffected by any client-rules change, by construction.

## 3. Approaches investigated

Three candidate restrictions were designed, each temporarily implemented and measured against the full targeted Group Loan rules test file (35 tests):

### Experiment 1 — remove `'advance_repayment'` from the top-level creation whitelist only
Edited `groupFundEventKinds()` (the list `d.kind in groupFundEventKinds()` checks against) to drop `'advance_repayment'`, while leaving the **separate**, literal `reversedKind` whitelist (row C above) untouched. This blocks creating any **new** standalone `advance_repayment` event while a reversal event (`kind == 'reversal'`, always in the whitelist) referencing a historical one as its `reversedKind` remains fully valid.

**Result: clean.** Exactly one test changed outcome — Phase 6D's own restored DIAGNOSTIC test (which exists specifically to create a **new** forged `advance_repayment` event) now correctly fails. Every other test in the file — loan creation, disbursement, ordinary repayment, both other DIAGNOSTIC budget tests, allocation changes, closing, reopening, corrections, purpose transfers, account-entry regression, concurrency, and the base-contract "loan event kinds" test — passed exactly as before (33/35 passed, 1 pre-existing skip, 1 now-correctly-failing).

### Experiment 2 — block a fresh `advanceAmount` on a new `kind == 'payout'` event, while still permitting it on a reversal copy
Designed (split the existing shared payout/reversal clause into a kind-conditioned branch) but **not separately measured**, because row B (§1) is already unreachable via the pre-existing budget wall — the "DIAGNOSTIC: measures whether this write fits the emulator's rule-evaluation budget" test (unchanged, still passing under Experiment 1) already proves any advance-carrying repayment fails on the ordinary path regardless of forgery. Adding an explicit block here would harden something that cannot currently be reached anyway, at the cost of a more invasive rule edit (a ternary inside an already-dense boolean chain) for zero practical gain. Documented here as considered and deliberately not pursued, not as an open gap.

### Experiment 3 — cheap kind-gating on `totals.advanced`/`totals.advanceRepaid` (no exact amount tie)
Added two short-circuited clauses to `groupFundLoanMoneyUpdate`:
```
&& (d.totals.get('advanced', 0) == r.totals.get('advanced', 0) || groupFundLoanEffectiveKind(ev) == 'payout')
&& (d.totals.get('advanceRepaid', 0) == r.totals.get('advanceRepaid', 0) || groupFundLoanEffectiveKind(ev) == 'advance_repayment')
```
This does **not** tie the amount to the event (that was Phase 5D's already-reverted attempt) — it only requires that the field not move at all unless the linked event's kind could plausibly explain it, reusing the already-computed `groupFundLoanEffectiveKind(ev)` with no extra document read.

**Result: broke everything.** Combined with Experiment 1, this pushed **15 of 35 tests** over the rule-evaluation budget: every disbursement test, every closing/reopening test, every correction test, the account-activity regression test, and the concurrency test. Only loan creation, repayment-with-advance's own (already-failing) tests, allocation changes, and purpose-transfer tests survived. This is a dramatically stronger and more general confirmation of Phase 5D's own finding ("Phase 5D tried the analogous exact check... and measured it over the emulator's rule-evaluation budget for disbursement, closing/reopening, closed-loan corrections, concurrency...") — it shows the budget has **no headroom at all** for any additional clause in `groupFundLoanMoneyUpdate`, not even a cheap, short-circuited, no-extra-read one. The already razor-thin margin documented since Phase 3A.3 is not an exaggeration.

## 4. Rule-expression budget measurements

| Operation | Baseline (current rules) | + Experiment 1 only | + Experiment 1 and 3 |
|---|---|---|---|
| Loan creation | Fits | Fits (unaffected — different rule path) | Fits |
| Disbursement (all 5 tests) | Fits | Fits | **Exceeds budget** |
| Ordinary repayment | Fits | Fits | Not separately isolated, but same function — see disbursement/closing above |
| Repayment with organiser advance (new) | **Already exceeds budget** (pre-existing, Phase 3A.3) | Exceeds budget (now for two independent reasons: budget AND the event kind itself could no longer be created if it were an advance_repayment; the payout-with-advanceAmount shape was never affected by Experiment 1 at all, since that touches a different list) | Exceeds budget (unchanged) |
| Reversal of advance-carrying repayment | **Already exceeds budget** (pre-existing) | Exceeds budget (unchanged) | Exceeds budget (unchanged) |
| New standalone `advance_repayment` event (forged) | Fits (the vulnerability) | **Blocked at the event-shape level, no budget measurement needed — refused before any amount is even considered** | Blocked (same) |
| Allocation changes (all 3 tests) | Fits | Fits | Fits (doesn't touch `lastEventId`, unaffected by either experiment) |
| Closing / reopening (all 6 tests) | Fits | Fits | **Exceeds budget** |
| Corrections on a closed loan (all 3 active tests) | Mixed (one already over budget by design, two others fit) | Same mix, unaffected | **All exceed budget** |
| Account-activity regression | Fits | Fits | **Exceeds budget** |
| Concurrency (stale version) | Fits | Fits | **Exceeds budget** |

## 5. Emulator test results

- **Baseline** (current, unmodified `firestore.rules`, as left by Phase 6D): 34/35 passed, 1 pre-existing skip (re-confirmed at the start of this phase, matching Phase 6D's own report).
- **Experiment 1 alone**: 33/35 passed, 1 skip, 1 test now correctly failing (the DIAGNOSTIC that exists specifically to demonstrate the gap this experiment closes) — **zero unintended regressions**.
- **Experiment 1 + Experiment 3**: 19/35 passed, 1 skip, **15 failures** — a severe, broad regression across disbursement, closing, reopening, corrections, account-activity, and concurrency.
- Experiment 2 was designed but not separately run (§3 explains why: the surface it would restrict is already unreachable).

All measurements were taken against a disposable copy of the real test file; the real `firestore/groupFundLoans.rules.test.ts` was never executed against modified rules, and the production `firestore.rules` was restored and verified byte-identical to its pre-experiment state before this report was written.

## 6. Recommended solution

**A safe, zero-risk, full-benefit solution exists for the one practically-reachable gap (row A), and it is narrow: Experiment 1 alone.**

- Remove `'advance_repayment'` from `groupFundEventKinds()`'s top-level creation whitelist only, leaving the separate `reversedKind` whitelist untouched.
- This closes the one gap that is both reachable (cheap enough to actually succeed) and growing (every day the mechanic stays retired, more could theoretically accumulate if left open) — forging a brand-new `advance_repayment` event, and with it, an arbitrary `totals.advanceRepaid` value with no real event behind it at all.
- It is free: removing a list element adds no expressions, and the measurement (§4, §5) shows literally zero other test changes outcome.
- It does not touch historical compatibility: reversing a real historical `advance_repayment` event continues to work (a different, untouched list governs that), and nothing about reading, correcting, or disbursing is affected.

**No safe, Firestore-rules-only solution exists for fully closing the residual gap** (a forged `advanceRepaid`/`advanced` delta riding on a **reversal of a real historical event**, or more generally, any exact tie between these two fields and their event). Both the original exact-tie attempt (Phase 5D) and this phase's own cheaper, non-amount-tying variant (Experiment 3) were measured to break between a third and nearly half of all Group Loan operations. **A trusted backend is necessary for that residual gap, if it is ever decided worth closing** — but the residual gap only applies to loans that already carry historical `advance_repayment` events from before Phase 6A (a fixed, non-growing set, believed empty in production per Phase 5F/6A), not to any newly-created data once Experiment 1 ships, so there is no urgency comparable to row A's.

**Recommended sequencing for a future phase** (not this one):
1. Implement Experiment 1 alone in `firestore.rules`, update Phase 6D's restored DIAGNOSTIC test to reflect the new, correct expectation (it should now assert `assertFails`, with a comment explaining the gap it used to demonstrate is now closed for new events; the two existing budget-only DIAGNOSTIC tests are unaffected and stay as they are).
2. Do not attempt Experiment 2 or Experiment 3 — both are either redundant (2) or actively harmful (3) given the measurements in this report.
3. Leave the residual (reversal-of-historical-event) gap explicitly documented and accepted, exactly as Finding A already is, unless a future decision is made to route that one narrow case through a trusted backend — which would be new scope, not a rules change.

## 7. Risks and unresolved questions

- **Experiment 1's own historical-compatibility claim was verified against the existing test suite, not against a live production document.** No production Firestore data was read or touched this phase; the claim that "no production loan has a historical `advance_repayment` event" rests on Phase 5F/6A's own finding that `GROUP_LOAN_ADVANCE_OPS_ENABLED` was never set in this repo's own config — a strong but not certainty-level signal, since production data was explicitly out of scope for this audit.
- **The budget is confirmed to have zero headroom for `groupFundLoanMoneyUpdate` specifically** — this phase's Experiment 3 measurement is the first time a *cheap, no-extra-read* addition has been shown to break this many operations at once; prior phases (3A.3, 5D) only ever added one exact-tie clause at a time. This raises a real, if modest, concern that this function is now extremely brittle to *any* future change, not just advance-related ones — worth flagging to whoever next touches it, independent of this phase's own scope.
- **Whether to pursue the residual reversal-forgery gap via a trusted backend is a product/risk decision, not a technical one** — this report does not recommend it, since the gap is self-only, unexploitable cross-user, and bounded to a shrinking historical set, but the decision is left open for the user's own judgment rather than assumed.
- **This phase did not re-verify the full (43-file) rules suite under Experiment 1** — only the targeted Group Loan file was measured, since the brief's own scope was the Group Loan rule surface specifically and the two touched functions (`groupFundEventKinds()`, `groupFundLoanMoneyUpdate`) are not referenced by any other collection's rules. A future implementation phase should still run the full suite once, as every other phase in this epic has, before considering the change final.

**Stopping here per instruction — recommendation not implemented, nothing committed, nothing deployed, no next phase started.**
