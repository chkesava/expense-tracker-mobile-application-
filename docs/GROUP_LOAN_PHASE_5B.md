# Group Loan, Phase 5B: Loan Closure, Reopening & Advance Recovery

**Follows:** `GROUP_LOAN_PHASE_5A_AUDIT.md` (the finding this phase exists to close), Phase 2.1/2.2 (the builders themselves), Phases 4C/4F/4G/4H/4I (the `runLoan` hook pattern and every sheet convention reused here). **No financial builder, Firestore rule, or Supabase file was touched** — confirmed by `git status`: `shared/utils/groupFundWrites.ts`, `shared/utils/groupLoanMath.ts`, `firestore.rules`, and every file under `supabase-readmodel/` are all absent from this phase's diff. `GROUP_LOAN_ADVANCE_OPS_ENABLED` is referenced nowhere in any new or changed file. Nothing was deployed; no remote Firebase/Supabase was touched; no changes were committed.

## What was inspected first

Per the brief, and directly re-confirmed from source rather than assumed from the audit's own summary:
- `buildCloseGroupLoan` (`groupFundWrites.ts:1863`) — takes only `(ctx, fund, loan)`, no input object. Refuses unless `|loan.totals.outstanding| ≤ 0.005` (`loan_outstanding`). No `approved` field exists on this builder at all — "require explicit confirmation before closing" (requirement 1) is therefore necessarily a UI-only concern, not something to thread through to the builder.
- `buildReopenGroupLoan` (`groupFundWrites.ts:1744`) — takes `(ctx, fund, loan, { approved, reason })`. Already requires `approved === true` (`approval_required`) and a non-empty, trimmed, ≤500-char reason (`reason_required`/`note_too_long`, `GROUP_LOAN_LIMITS.reopenReasonMax`), and refuses if the fund already has a *different* active loan (`loan_active_exists`). Writes both the fund (restores the loan's two purposes, sets `activeLoanId`) and the loan (`status: "active"`, `reopenedAtMs`, appends to `reopenHistory` — confirmed append-only: `[...(loan.reopenHistory ?? []), {...}]`, never replacing).
- `buildAdvanceReimbursement` (`groupFundWrites.ts:1607`) — takes `(ctx, fund, loan, { amount, date, accountId, note? })`. Bounded by three independent checks, all already in the builder: what's actually owed (`advanced − advanceRepaid`), what the loan's own repayment purpose holds, and what the chosen account holds. Writes an `advance_repayment`-kind event with **no account balance leg** (confirmed: `moneyPlan`'s `balanceLegs` for this event kind is empty — *"No balance moves — the money is already in the organiser's account; it just stops being held for others"*, the builder's own doc comment).
- **Existing test coverage, re-confirmed before writing anything new**: `shared/utils/groupLoanAccounting.test.ts`'s `"organiser advance"` and `"corrections after closure"` describe blocks, and `firestore/groupFundLoans.rules.test.ts`'s `"closing and reopening"` describe block, already covered the close→reopen→correct chain, single-advance reimbursement, and the rules-level enforcement of all three — in more depth than this phase's own report initially expected. This materially narrowed what needed to be newly tested (§"Tests," below).

## What was built

### 1. `hooks/useGroupFundActions.ts` — three new actions, same `runLoan` pattern as every prior loan action

`closeLoan(fundId, loanId, eventId)`, `reopenLoan(fundId, loanId, eventId, { approved, reason })`, `reimburseAdvance(fundId, loanId, eventId, input: AdvanceReimbursementInput)` — each a one-line call into the existing `runLoan` wrapper (Phase 4C, unmodified) around the existing, unmodified builder. `closeLoan`/`reopenLoan` touch no event document (same idempotency note as `changeLoanAllocation`, Phase 4I: their safety against a retry is the loan's own `version` expectation, not an event id). `reimburseAdvance` **does** write an event (`advance_repayment`), so its idempotency is the ordinary event-id-reuse mechanism every other event-based write here already relies on.

### 2. `components/groupFunds/GroupLoanReopenSheet.tsx` (new)

A single required field — **reason** — with a live character counter against `GROUP_LOAN_LIMITS.reopenReasonMax` (500). Pressing "Review and reopen" only opens a confirmation dialog (`appDialog.show`) restating the reason back to the organiser; `{ approved: true, reason }` is only ever sent from inside that dialog's own "Approve and reopen" button — there is no code path that reaches `reopenLoan` with `approved: true` any other way. Client-side pre-checks (`reason.trim().length > 0`, `≤ 500`) mirror, not replace, the builder's own `reason_required`/`note_too_long` gates.

### 3. `components/groupFunds/GroupLoanAdvanceReimbursementSheet.tsx` (new)

Captures amount, date, account, and an optional note — pre-filled with the current full amount owed (`Math.max(0, advanced − advanceRepaid)`) so a full reimbursement is the zero-effort default, with partial reimbursement just as available by editing the amount down. Every bound it pre-checks (`exceeds_advance`, `exceeds_held`, `exceeds_account_held`) reads the exact same already-public fields the rest of the app already reads directly elsewhere (`fund.byPurpose[loan.purposeId]?.held`, `fund.heldByAccount[accountId]`, `loan.totals.advanced/advanceRepaid`) — not a recalculation of anything, and the builder remains the authoritative gate regardless.

### 4. `app/(app)/group-funds/[id]/loan.tsx` — closure/reopen buttons, an advance-recovery entry, and the Undo fix

- **"Close this loan"** — shown only when `loan.status === "active" && |loan.totals.outstanding| ≤ 0.005` (mirroring, not replacing, `loan_outstanding`). A confirmation dialog (requirement 1) is the only way to actually call `closeLoan`.
- **"Reopen this loan"** — shown only when `loan.status === "closed"`, opens the new reopen sheet.
- **"Pay back the organiser"** — added to the existing "Repayment progress (actual)" section (requirement 2's own specified location), shown only when `advanced − advanceRepaid > 0`.
- **Closed-loan Undo fix (requirement 3)**: `onRepaymentPress`'s action menu now only offers "Undo" when `loan.status === "active"`. Per Phase 5A's own finding (re-confirmed again this phase by re-reading `buildReversal`'s dispatch), **both** reversal paths — the ordinary client path and the trusted backend's `reverse_repayment` mode — already call the exact same `repaymentUndo`, which already refuses `loan_closed` authoritatively; this change only removes the now-pointless menu option rather than letting the user hit a guaranteed, avoidable failure. "Correct details" is **not** hidden — `buildLoanRepaymentCorrection` works on a closed loan by design, and hiding it would have removed a feature that works correctly.

## Financial behavior and validation

| Requirement | How it's satisfied |
|---|---|
| Explicit confirmation before closing | A confirmation dialog is the only call site for `closeLoan`; no other code path reaches it. |
| Reopening requires a mandatory reason (trimmed, ≤500 chars) | Enforced in the sheet before even opening the approval dialog, and again (authoritatively) by `buildReopenGroupLoan` itself — unchanged. |
| Preserve validation, version checks, append-only reopen history, historical allocations/schedule/events | No builder was touched; every one of these guarantees is exactly what `buildCloseGroupLoan`/`buildReopenGroupLoan` already provided before this phase. This phase only adds callers. |
| Closed loans can be reopened for permitted corrections | Directly enabled by wiring `reopenLoan` — the correction itself (`buildLoanRepaymentCorrection`, via the existing "Correct details" flow from Phase 4G) was already capable of running once a loan is active again; nothing there needed to change. |
| Display outstanding advance owed; allow partial or full reimbursement | "Pay back the organiser" is pre-filled with the full owed amount but freely editable down for a partial reimbursement — both paths call the same `reimburseAdvance` action. |
| Validate against the outstanding advance | The sheet's own pre-check (`amountValue > owed`) and the builder's own `exceeds_advance` check, both active. |
| Preserve existing fund/account balance and event accounting rules | `buildAdvanceReimbursement` itself is unmodified; it already writes no account-balance leg (confirmed again this phase by reading `moneyPlan`'s own output for this event kind) — this phase adds no new accounting behavior, only a caller for an existing one. |

## Historical-data protection (re-confirmed, not newly built)

`buildCloseGroupLoan` only ever sets `status`/`closedAtMs` and archives two purposes; `buildReopenGroupLoan` only ever sets `status`/`reopenedAtMs` and *appends* to `reopenHistory`. Neither touches `schedule`, `allocations`, or any `GroupFundEvent`. This was true before this phase and remains true — confirmed by re-reading both functions in full rather than re-asserted from memory, since this phase's whole job was to wire callers to code whose correctness had already been established.

## Tests

**Existing coverage, located and confirmed sufficient before writing anything new** (per the brief's own instruction to add tests only where coverage is insufficient):
- `shared/utils/groupLoanAccounting.test.ts`'s `"corrections after closure"` block already had *"a correction that changes a closed loan's principal needs an explicit reopen, which never overrides another loan"* — the exact close → reopen → correct chain, including the `loan_active_exists`/`approval_required` edge cases.
- Its `"organiser advance"` block already had full single-advance creation, partial reimbursement with `exceeds_held`/`exceeds_advance` refusals, and the reversal-interaction edge case (`advance_already_repaid`).
- `firestore/groupFundLoans.rules.test.ts`'s `"closing and reopening"` block already exercised close/reopen against the **real Firestore rules emulator**, including a documented, pre-existing, unrelated flakiness note (*"KNOWN ISSUE… closing a loan reached via this exact… sequence intermittently fails against the emulator with the same 'maximum of 1000 expressions' error seen on the organiser-advance and correction paths"*) — left exactly as-is, not touched, per the instruction not to weaken or paper over an existing, already-documented issue.

**Gaps found and filled, added to `shared/utils/groupLoanAccounting.test.ts`** (10 new tests, 3 new `describe` blocks):
1. **Reopen reason validation** — missing/empty/whitespace-only reason, exactly-500-char (accepted) vs. 501-char (refused), and that surrounding whitespace is trimmed before either check.
2. **Multiple advances then a single reimbursement** — two separate advance-carrying repayments summing correctly in `totals.advanced` (not just the latest overwriting the first), a reimbursement covering only part of the combined owed amount, a reimbursement refused for exceeding what's actually held, and a full reimbursement of both advances bringing the owed amount to exactly zero.
3. **Duplicate submissions and stale versions, at the pure-function layer** — three tests stating precisely what idempotency guarantee each builder actually provides and why: `closeLoan`/`reopenLoan` propose the identical `version.next` on a retry from the same in-memory state (demonstrating why Firestore's own precondition — not the pure function — is what actually rejects a real-world stale retry), and `reimburseAdvance`'s retry safety is event-id reuse, not version, since it does write an event.

**One honest gap noted, not filled this phase:** `firestore/groupFundLoans.rules.test.ts` has a negative test confirming a *forged, standalone* `advance_repayment` event is refused by rules, but **no positive rules-level test confirming `buildAdvanceReimbursement`'s own legitimate output is accepted** by the real Firestore rules emulator (unlike close/reopen, which both have one). This was discovered while confirming existing coverage for this phase, not introduced by it. Given the brief's scope (wire the builders; add tests where the *pure-function* coverage was insufficient) and that adding a new rules-emulator test is a ~9-minute-per-run addition to an already large phase, this was **not** added here — flagged for a follow-up instead of silently left out.

### Results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| The updated test file alone | `npx vitest run shared/utils/groupLoanAccounting.test.ts` | **31/31 passed** (21 existing + 10 new) |
| All related Group Loan/Group Fund suites | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanPrincipals.test.ts shared/utils/groupLoanWrites.test.ts` | **8 files, 185/185 passed** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,639/9,639 passed** (9,629 → 9,639, exactly the 10 new tests) |
| Firestore rules emulator suite | *not re-run this phase* | No rule file changed, and no new client-write shape was introduced beyond what `firestore/groupFundLoans.rules.test.ts`'s existing `"closing and reopening"` block already exercises against the real emulator (re-confirmed by reading it, above) — the suite was already run clean (43/43 files, 774/775) in `GROUP_LOAN_PHASE_5A_AUDIT.md` moments before this phase began, with nothing since to invalidate that result |

## Files changed

| File | Change |
|---|---|
| `hooks/useGroupFundActions.ts` | +3 actions: `closeLoan`, `reopenLoan`, `reimburseAdvance`, each one line via the existing `runLoan` |
| `components/groupFunds/GroupLoanReopenSheet.tsx` | **New** |
| `components/groupFunds/GroupLoanAdvanceReimbursementSheet.tsx` | **New** |
| `app/(app)/group-funds/[id]/loan.tsx` | Close/reopen buttons, advance-reimbursement entry, `onRepaymentPress`'s Undo gating fixed to `loan.status === "active"` |
| `shared/utils/groupLoanAccounting.test.ts` | +10 tests in 3 new `describe` blocks (reopen-reason validation, multiple advances, duplicate-submission/stale-version semantics) |
| `docs/GROUP_LOAN_PHASE_5B.md` | **New**, this document |

No changes were committed (per the brief's own restriction).

## Limitations and unresolved issues

1. **No positive rules-emulator test for `buildAdvanceReimbursement`'s own output** (discovered, not fixed, this phase — see above).
2. **The documented emulator flakiness on the close/reopen/organiser-advance/correction paths is pre-existing and untouched** — this phase neither caused nor fixed it; it's the same "maximum of 1000 expressions" rule-budget class of issue traced back to Phase 3A.3.
3. **No live device/Expo-web QA was performed** — consistent with every prior UI phase in this epic (no screen-render test harness exists in this repo).

## Manual QA still required

1. Fully repay a loan, confirm "Close this loan" appears only then, confirm the dialog and that closing correctly hides the repayment/allocation-change buttons (Phase 4H/4I's own existing gating, now finally reachable).
2. Reopen a closed loan, confirm the reason character counter and the approval dialog's restated reason are both correct, and that "Record a bank repayment"/"Propose an allocation change" reappear afterward.
3. Record an advance-carrying repayment, confirm "Pay back the organiser" appears with the correct pre-filled owed amount, record a partial reimbursement, confirm the owed figure updates correctly, then fully reimburse and confirm the button disappears.
4. Confirm "Undo" no longer appears in a closed loan's repayment menu, while "Correct details" still does.

**Stopping here, as instructed. Not proceeding to another phase. Waiting for review.**
