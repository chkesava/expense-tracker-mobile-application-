# Group Loan, Phase 5A: End-to-End Financial Reconciliation and Edge-Case Audit

**Scope: audit and verify only.** No production code was changed. `git status` is clean of any source change from this phase (only this document is new). No deploy, no remote Firebase/Supabase access, no Docker/container action, `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched.

## Executive summary

The Group Loan feature's **calculation core (Phase 1/2 engine) and every write builder that has shipped so far are financially sound** — every scenario traced below resolves to already-tested, correctly-guarded code, with the mechanisms (effective-dated allocations, split validation, idempotency, dual-write parity) working as designed and cross-checked directly against source, not assumed from memory.

**The one material finding is not a calculation defect — it's a completion gap.** Three write builders that the engine and the UI both already depend on conceptually (`buildCloseGroupLoan`, `buildReopenGroupLoan`, `buildAdvanceReimbursement`) are fully built and unit-tested, but **have zero caller anywhere in `hooks/` or `components/` or `app/`** — confirmed by direct search, not inferred. Concretely:
- **A loan can never actually be closed through the app today.** Every "once the loan is closed" branch already built across Phases 4E–4I (hiding the disbursement button, hiding the allocation-change button, changing repayment-history copy) is currently dead code in production use, because nothing can ever set `loan.status` to `"closed"`.
- **A loan can never be reopened**, for the same reason — moot until the above is fixed, but the reopen-tracking fields (`reopenedAtMs`, `reopenHistory`) already displayed on the Loan Overview screen can likewise never be populated.
- **An organiser can never record paying themselves back** for money they advanced — `loan.totals.advanced − advanceRepaid` ("Organiser advance owed," already displayed on screen) can only ever grow, never shrink, through any UI path that exists today.

Nothing here contradicts any prior phase's own report — each of those phases correctly scoped disbursement/repayment/allocation UI and explicitly left closure/reopen/advance-recovery out of scope. This audit's job was to connect those scoping decisions across phases and confirm whether the resulting whole still hangs together, and this is where it doesn't yet.

**Overall audit status: PASS on correctness, with one confirmed completion gap (not a defect) recommended for a dedicated next phase.**

## Audit method

Each scenario below was traced the way the brief asked: UI/action → builder → persistence → Firestore rules → read model, reading the actual current source (not relying on any earlier phase's description of it), and checked against existing test coverage. Commands actually run are listed in §"Commands and results"; nothing here states a result without having run or read the thing it describes.

---

## Scenario 1 — Loan creation and principal calculations (Per Member / Total)

**Chain:** `GroupFundLoanFormSheet` (4D) → `actions.createLoan` (4C) → `buildCreateGroupLoan` → `groupLoanPrincipal`/`projectGroupLoan` (`groupLoanMath.ts`) → `firestore.rules`'s loan-create guard → `group_fund_loans` read-model mapping (3B.3).

**Verified:**
- `groupLoanPrincipal` (`groupLoanMath.ts:154`): `per_member` mode computes `principalPerMember × participantCount` **in whole paise** (`toPaise`/`fromPaise`), never floating-point rupees directly — avoids the classic `0.1 + 0.2` class of rounding defect. `total` mode uses the entered amount directly. Both bounded by `GROUP_LOAN_LIMITS.maxAmount` (999,999,999).
- `participantCount` is **derived from `memberIds.length`**, never a separately-entered number that could disagree with the actual member list (confirmed in `buildCreateGroupLoan`, `groupFundWrites.ts:1330`) — eliminates an entire class of "count says 5, list has 4" bug.
- Existing tests (`groupLoanPrincipals.test.ts`, 11 tests, re-run clean) cover both modes, the `principal_too_large`/`principal_too_small`/precision-boundary cases.

**No defect found.** Phase 4D's UI correctly has no separate "participant count" field, matching the model exactly (documented in `GROUP_LOAN_PHASE_4D.md`, re-confirmed here against current source).

---

## Scenario 2 — Bank disbursement; sanctioned vs. disbursed vs. interest-bearing principal

**Chain:** `GroupLoanDisbursementSheet` (4H) → `actions.disburseLoan` (4C) → `buildLoanDisbursement` → `firestore.rules` → read model.

**Verified:**
- The three principals are genuinely independent stored fields (`sanctionedPrincipal`, `interestBearingPrincipal`, `totals.disbursedPrincipal`) — confirmed in `GroupLoan`'s own type (`groupFundLoan.ts:155-164`), each with its own doc comment stating it's never derived from or assumed equal to another.
- **Confirmed, deliberate design (not a defect): disbursement is accountless** — `buildLoanDisbursement` writes no `accountEntries` row and credits no account balance (`groupFundWrites.ts:1547-1590`, re-read this phase). This means **net-worth neutrality depends on the organiser separately updating whichever real account received the bank's money** (`shared/utils/netWorth.ts`'s `groupFundHeld` liability only offsets an asset-side increase if one is ever recorded). If an organiser disburses but never reflects the deposit in any tracked account, net worth understates by the disbursed amount until they do — this is the exact, already-documented tradeoff from Phase 3A.2 (*"a disbursement is NOT proof the money reached one of the organiser's own tracked accounts… A reconciliation screen that reads `totals.held − Σ heldByAccount` as 'unattributed' already renders this correctly"*). **Restated here as a confirmed, intentional limitation worth the user's awareness, not a newly-found bug.**
- Single-disbursement invariant (`loan_already_disbursed`) and the `exceeds_principal` bound are both already tested (`groupLoanAccounting.test.ts`, `groupLoanPrincipals.test.ts`) and were re-confirmed sufficient during Phase 4H rather than re-implemented.

**No defect found.** One confirmed, already-documented limitation restated above.

---

## Scenario 3 — Member contributions, partial payments, reversals, effective-dated allocations

**Chain:** `GroupFundLoanDuesSection` (4F) → `actions.addContribution` (pre-existing Group Fund action, unchanged) → `buildContribution` → `firestore.rules` → read model; display via `groupLoanMemberDues` (4F) composing `memberDuesFor`/`allocationFor` (Phase 2) + `memberMonthStatus` (pre-existing).

**Verified:**
- `memberMonthStatus` only ever counts `kind === "contribution"` events (and their reversals) for received amounts — **a bank repayment (`kind: "payout"`) is structurally never countable as a member due**, confirmed by direct read of the filter condition (`groupFundMath.ts:358`). This is the hard guarantee behind "never treat member contributions as bank repayments" across every phase that touches this, not just an assertion.
- Effective-dating: `appendGroupLoanAllocation`'s own test (`groupLoanMath.test.ts`, *"an appended change leaves earlier months and allocations exactly as they were"*) and Phase 4F's own test (*"respects effective-dated allocations: an appended change never moves an earlier month's dues"*) both directly assert this holds. Re-run clean this phase.
- Partial/several-contributions-in-one-month: `memberMonthStatus`'s summation over all matching events handles this with no special-casing needed (confirmed by reading the loop; no "first contribution wins" or similar defect).

**No defect found.**

---

## Scenario 4 — Actual bank repayments with principal/interest splits

**Chain:** `GroupLoanRepaymentSheet` (4G) → `actions.recordLoanRepayment` (4C, ordinary) → `buildLoanRepayment` → `firestore.rules` → read model.

**Verified:**
- `validateGroupLoanRepayment` (`groupLoanMath.ts:543`) enforces `principalPart + interestPart === amount` **in whole paise** (`toPaise(principal) + toPaise(interest) !== toPaise(amount)` → `split_mismatch`) — a floating-point-safe equality check, not a `===` on raw rupee floats.
- Partial, interest-only, and multiple-per-month repayments are explicitly supported by the builder's own doc comment and exercised by existing tests (`groupLoanAccounting.test.ts`) — re-confirmed, not re-tested, since Phase 4G's own report already traced this correctly.
- The `advance` field is **type-excluded** from `recordLoanRepayment`'s input (`Omit<LoanRepaymentInput, "advance">`) — confirmed in `useGroupFundActions.ts`, so an advance-carrying repayment is structurally unreachable via this path, forcing the trusted-backend route (see Scenario 5).

**No defect found.**

---

## Scenario 5 — Organiser advances, advance recovery, outstanding advance calculations

**Chain (advance-carrying repayment):** `GroupLoanRepaymentSheet` → `useGroupLoanAdvanceActions.repayWithAdvance` → `planGroupLoanAdvanceOp` (`repay_with_advance` mode, refuses if `advance ≤ 0`) → `buildLoanRepayment` (same builder as a plain repayment, `advanceAmount` folded into the event) → Admin SDK transaction → best-effort read-model push.

**Chain (advance recovery) — CONFIRMED GAP:**
```
buildAdvanceReimbursement (shared/utils/groupFundWrites.ts:1607) — fully implemented, unit-tested
                           ↓
                    NO CALLER ANYWHERE
          (confirmed: zero matches in hooks/, components/, app/)
```
**Finding (HIGH — completion gap, not a calculation defect):** `loan.totals.advanced − loan.totals.advanceRepaid` ("Organiser advance owed," already displayed on the Loan Overview screen since Phase 4E) can only ever **increase** through the existing UI (every repayment that carries an advance adds to `totals.advanced`), and can **never decrease**, because the one builder that would do so (`buildAdvanceReimbursement`) has no hook action and no screen. An organiser who covers part of a repayment from their own pocket today has no way, through this app, to ever record being paid back for it.

**Also verified, correct:** `repaymentUndo`'s own guard — *"An advance the group has already paid (part of) back can't be undone first"* (`groupFundWrites.ts:1198-1201`) — is logically sound and already tested, but is currently unreachable in practice since nothing can ever create an `advanceRepaid` value to make this guard's "already repaid" branch trigger. Not a defect; flagged only because it's additional evidence the recovery path was designed for and then never wired.

**Recommended fix (see priority table):** build the hook action + a minimal UI entry (likely on the Loan Overview screen's existing "Repayment progress (actual)" section, which already shows the figure this would reduce) — the builder itself needs no change.

---

## Scenario 6 — Repayment reversals and corrections, including closed-loan scenarios

**Chain:** both the ordinary path (`actions.reverse` → `buildReversal`) and the trusted-backend `reverse_repayment`/`correct_repayment` modes call **the same underlying functions** — confirmed directly: `planGroupLoanAdvanceOp`'s `reverse_repayment` branch calls `buildReversal(ctx, docs.fund, { …, loan: docs.loan })`, the identical function `[id]/loan.tsx`'s plain-repayment "Undo" calls. This is a single source of truth for the closed-loan guard, not two parallel implementations that could drift.

**Verified:**
- `repaymentUndo` (`groupFundWrites.ts:1183`) refuses with `loan_closed` when `loan.status !== "active"` — **reversing a plain repayment on a closed loan is correctly blocked**, preserving the deliberate "reopen first" design from Phase 2.2, and this guard is shared by both reversal paths as shown above.
- `buildLoanRepaymentCorrection` (`groupFundWrites.ts:1670`) correctly works on **both** active and closed loans, only constraining the replacement's principal to match the original exactly when the loan is closed (`loan_correction_invalid` otherwise) — re-verified this phase against current source, matching exactly what Phase 4G's own correction (fixing the client-side pre-check for this same bound) already assumed and tested for.
- `reverse_repayment` (trusted backend) itself refuses to reverse a repayment that never had an advance (`not_an_advance_repayment`) — by design, so the ordinary client path remains the only route for a plain reversal, confirmed consistent with Phase 4G's own routing table.

**Finding (LOW — UI polish, not a financial risk):** `[id]/loan.tsx`'s repayment action menu (`onRepaymentPress`) offers **"Undo" unconditionally** whenever `canReverseGroupFundEvent` allows it, with no client-side check for `loan.status === "closed"` before showing the option for a **plain** (non-advance) repayment. The server-side guard (`repaymentUndo`'s `loan_closed` refusal, above) already prevents any incorrect state change — this is purely an avoidable failed round trip (the user taps "Undo," gets an error, nothing bad happens) rather than a defect with consequences. **Currently unreachable in practice anyway**, since (per Scenario 7, below) no loan can actually reach `"closed"` status through the app today — recommended to fix together with the closure-wiring gap, not separately.

---

## Scenario 7 — Loan closure, reopening, and historical record integrity

**Chain:** `buildCloseGroupLoan`/`buildReopenGroupLoan` — fully built, both already pass through `firestore.rules`'s own loan-update guard and both are directly referenced only in tests, confirmed by search.

**Finding (HIGH — the central finding of this audit, restated with its exact evidence):**
```
grep -rn "buildCloseGroupLoan\|buildReopenGroupLoan" hooks/ components/ app/   →  no matches
```
Neither builder has a hook action in `useGroupFundActions.ts`, nor any button/screen anywhere. **A Group Loan, once created, can never be closed or reopened through this application as it stands today.** Every closed-loan branch built across Phases 4E (status display), 4G (correction-on-closed-loan routing), 4H (hide disbursement button), 4I (hide allocation-change button) is correctly written but currently exercised by nothing in production use.

**Historical-record integrity — verified, no defect:** `buildCloseGroupLoan` only ever sets `status`/`closedAtMs` and archives the two loan-owned purposes (repayment, proceeds) — it does not touch `schedule`, `allocations`, or any event. `buildReopenGroupLoan`'s own doc comment and its `loan.status !== "closed"` precondition (confirmed, `groupFundWrites.ts:1751`) likewise only flips status/records the reopen reason in `reopenHistory` (append-only, confirmed by type: `GroupLoanReopenRecord[]`) — neither rewrites a single historical figure. If/when wired, this part needs no further verification; it was already correct.

---

## Scenario 8 — Fund held balance, account balances, and net-worth calculations

**Chain:** `fund.totals.held` (every money-moving builder) → `shared/utils/netWorth.ts`'s `groupFundHeld`/`groupFundAdvancesOwed` inputs → `composeNetWorth`.

**Verified:**
- `netWorth.ts` already treats **all** Group Fund held money as a liability (`groupFundLiabilities = max(0, groupFundHeld)`) and all organiser-advance amounts owed **to** the user as an asset (`groupFundAdvanceAssets = max(0, groupFundAdvancesOwed)`) — this is **generic Group Fund machinery**, not loan-specific code, so a loan's disbursement/repayment/held changes flow into net worth through the exact same path every other Group Fund purpose already uses. No loan-specific net-worth code exists to audit separately, and none is needed.
- `groupFundsHeldUnknown`/`groupFundAdvancesUnknown` flags (confirmed in the type, `netWorth.ts:120,124`) mean a missing/unloaded figure is never silently treated as zero — consistent with this codebase's broader "never fabricate a balance" convention.

**No defect found.** The one real interaction with Group Loans specifically is Scenario 2's accountless-disbursement tradeoff, already covered there rather than duplicated here.

---

## Scenario 9 — Idempotency, retries, duplicate submissions, transaction consistency

**Verified across every write path, by mechanism (not assumed — each confirmed against the exact code this session already built or re-read):**

| Write | Idempotency mechanism | Confirmed |
|---|---|---|
| Ordinary event-based (`addContribution`, `recordPayout`, `recordLoanRepayment`, `disburseLoan`, …) | Client mints the event id once (`newEventId()`), reuses on retry; server-side rules/`commitMutations` treat a repeat `set`/`create` of the same id as already-applied | Yes — consistent `eventIdRef.current ??= newEventId()` pattern confirmed in every sheet across 4D/4G/4H |
| Trusted backend (`repay_with_advance`, `reverse_repayment`, `correct_repayment`) | `txn.create()` (never `set()`) on a deterministic event id server-side — a retry throws `already-exists`, caught and returned as `alreadyApplied: true` (confirmed in `group-loan-advance-ops.ts`, unchanged since Phase 3B.1) | Yes, re-confirmed this phase |
| Loan-document-only updates with no event (`buildLoanAllocationChange`, and `buildLoanDisbursement`/`buildCloseGroupLoan`/`buildReopenGroupLoan`'s own loan-side writes) | Optimistic concurrency: `version: { kind: "expect", next: loan.version + 1 }` — a retry of an already-applied write targets a now-stale expected version and is rejected by the rules-enforced precondition, never reapplied | Yes — traced for `changeLoanAllocation` specifically this phase (not previously stated this precisely): this write has **no event document at all**, so its idempotency is entirely the version-expectation check, distinct from (and correctly so, given there's nothing to key an event id on) the event-id-reuse mechanism every other write uses |

**No defect found.** This is the one area where this audit sharpened an existing claim (Phase 4I's own report already noted the allocation change uses version-expectation "idempotency," but did not spell out *why* that's sufficient on its own with no event id involved — now stated precisely above).

---

## Scenario 10 — Firestore ↔ Supabase read-model consistency and existing security invariants

**Verified:**
- **Rules suite, re-run fresh this phase**: `npm run test:rules` → **43/43 files, 774 passed, 1 skipped, exit 0**. No rule has changed since Phase 4B (confirmed: `firestore.rules` doesn't appear in any phase's diff from 4C onward), so this is a confirmation run, not a new-behavior check — and it is a genuine one, run against current source, not assumed.
- **Read-model coverage**: `group_fund_loans`' mapping (`shared/utils/readModel/mapping.ts`, built in Phase 3B.3) stores `schedule`/`allocations`/`totals` entirely inside the `doc` jsonb column (R4.1 — SQL never computes a financial figure). Phase 4I's new `allocations` array writes land inside that same `doc` column with no new typed field needed — confirmed no read-model change was required for any UI phase since 3B.3, and none was made.
- **Live parity, already established**: Phase 3B.4's own local, disposable end-to-end run (Firestore emulator + local Supabase) already exercised all three trusted-backend operations and found `totalsMatch=true scheduleMatch=true typedColsMatch=true` for every case tested — this audit did not repeat that live run (no genuine requirement for it arose; nothing changed in the sync/mapping layer since), but references it as the most recent concrete evidence of dual-write correctness.
- **`buildLoanAllocationChange`'s write is loan-only** (`mode: "none"` on the fund plan) — confirmed this doesn't desynchronize the fund document from the read model, since nothing about the fund document actually changes for an allocation update.

**No defect found.**

---

## Confirmed defects, risks, and missing test coverage — consolidated, prioritized

| # | Finding | Category | Severity | Files/functions |
|---|---|---|---|---|
| 1 | No UI/hook path to close a Group Loan | Completion gap | **High** | `shared/utils/groupFundWrites.ts:buildCloseGroupLoan`; needs a `hooks/useGroupFundActions.ts` action + a screen entry point |
| 2 | No UI/hook path to reopen a closed Group Loan | Completion gap | **High** (blocked on #1 to even matter) | `shared/utils/groupFundWrites.ts:buildReopenGroupLoan`; same hook/screen work as #1 |
| 3 | No UI/hook path to record an organiser advance being paid back | Completion gap | **Medium-High** | `shared/utils/groupFundWrites.ts:buildAdvanceReimbursement`; needs a hook action + a UI entry point, likely on the existing "Repayment progress (actual)" section |
| 4 | Repayment action menu offers "Undo" for a closed loan's plain repayment, which always fails server-side | UX polish (not a financial risk — server-side guard is correct) | **Low** | `app/(app)/group-funds/[id]/loan.tsx:onRepaymentPress`; fix alongside #1 since it's unreachable until a loan can actually close |
| 5 | No integration test chains close → reopen → correct-a-closed-loan-repayment end to end (each builder is unit-tested alone; the sequence isn't) | Missing test coverage | **Medium** | Would live in `shared/utils/groupLoanWrites.test.ts`/`groupLoanAccounting.test.ts` once #1/#2 are wired |
| 6 | No test exercises two advances on the same loan compounding (`totals.advanced` across multiple advance-carrying repayments, then one reimbursement) | Missing test coverage | **Low-Medium** | Same files as #5; blocked on #3 existing to reimburse against |
| 7 | Accountless disbursement's net-worth-neutrality assumption depends on the organiser separately tracking the receiving account — already documented, restated here for visibility | Confirmed, intentional limitation (not a new defect) | **Informational** | `shared/utils/groupFundWrites.ts:buildLoanDisbursement`, `shared/utils/netWorth.ts` |

**Recommended fix priority:** #1 and #2 together (closing is meaningless without the ability to reopen for a correction afterward — Phase 2.2's own reopen mechanism exists specifically to support post-closure corrections), then #3, then #5/#6 as tests once the UI exists to generate the scenarios, then #4 as a small follow-up polish alongside #1.

---

## Commands and test results

| Check | Command | Result |
|---|---|---|
| Full repository suite | `npx vitest run` | **693/693 files, 9,629/9,629 passed** |
| Firestore rules emulator suite | `npm run test:rules` | **43/43 files, 774 passed, 1 skipped, exit 0** |
| Targeted source searches (not test runs — direct evidence for the gap findings) | `grep -rn "buildCloseGroupLoan\|buildReopenGroupLoan" hooks/ components/ app/` and `grep -rn "buildAdvanceReimbursement" ... | grep -v test` | **Zero matches each** — the basis for findings #1–#3 |
| Existing coverage re-confirmed (not re-run with new tests, since none were needed or added) | `groupLoanPrincipals.test.ts`, `groupLoanAccounting.test.ts`, `groupLoanWrites.test.ts`, `groupLoanMath.test.ts`, `groupFundMath.test.ts` (all part of the full suite above) | Pass, unmodified |

**No new test was added** — this phase is audit-only per its own scope, and every scenario traced resolved either to already-adequate existing coverage or to a completion gap whose fix (wiring a builder to a hook/UI) belongs in a future implementation phase, not this one. No temporary test was judged necessary: the gaps found are "no caller exists," which a grep proves more directly than a test would, and the underlying builders' own correctness is already covered by existing tests re-confirmed above.

**Stopping here, as instructed. No production code was modified. Waiting for review before any fix or the next phase.**
