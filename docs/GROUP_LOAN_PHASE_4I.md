# Group Loan, Phase 4I: Member Allocation Management

**Follows:** Phase 1 (the calculation engine), Phase 2 (effective-dated allocations), `GROUP_LOAN_PHASE_4E.md`/`4F.md` (the Loan Overview screen, member-dues section), `GROUP_LOAN_PHASE_4H.md` (the stop-and-report precedent this phase repeats). **No financial builder, Firestore rule, or Supabase file was touched.** `GROUP_LOAN_ADVANCE_OPS_ENABLED` is referenced nowhere in this phase's files (confirmed by grep). Nothing was deployed.

## Existing architecture inspected, and one gap stopped-and-reported before implementing

Read, in full, before writing any UI code:
- `shared/types/groupFundLoan.ts` — `GroupLoanAllocation`'s exact fields: `effectivePeriod`, `memberIds`, `savingsPerMember?`, `approvedAtMs`, `approvedBy`, `note?`. **No per-member principal-amount field exists anywhere in this type.**
- `shared/utils/groupLoanMath.ts` — `allocationFor` (the effective-dated resolver, requirement 7's own mechanism, already built and tested), `memberDuesFor` (the equal-split installment resolver), `appendGroupLoanAllocation` (the append-only, non-retroactive, non-destructive pure state transition), `validateGroupLoanAllocation` (its own internal validator — checks `effectivePeriod`, `memberIds`, `savingsPerMember`, approval fields, note length; **nothing about a per-member amount, because there is none**).
- `shared/utils/groupFundWrites.ts` — `buildLoanAllocationChange`, the write-layer builder: already requires `approved: boolean` (requirement 4), already requires `effectivePeriod` (requirement 5), already calls `appendGroupLoanAllocation` + `loanMemberIssues` (requirements 6/7 — historical preservation and effective-dating are already fully built, not something this phase needed to add).
- `firestore.rules` — a dedicated `groupFundLoanAllocationUpdate` function already exists and is wired (`changed.hasOnly(['allocations', 'version', 'updatedAt'])`), checking append-only semantics directly in the rules layer (`d.allocations.size() == n + 1`, every earlier entry byte-for-byte unchanged). **The entire write path — builder and rules — was already production-ready before this phase; the gap below was the only thing stopping UI work.**

**The gap, reported before any UI was written:** requirement 8 asks to prevent "allocations… exceeding the applicable loan principal" and "negative amounts." No per-member principal amount exists anywhere to be negative or to exceed anything — an allocation only ever says *who* splits the installment equally (`memberIds`); the split itself (`allocateEqually`) is always bounded by construction (a share of a positive total split among a positive member count can't be negative or exceed the total). This was presented to the user with three options. **The user chose: equal-split only, display-derived** — "principal allocation" is a derived display figure (`loan.interestBearingPrincipal` split equally via the existing `allocateEqually`), with nothing new to persist or independently validate; the UI only changes *who* shares the loan, never a per-member amount. No data model or builder change resulted from this.

## What was built

### 1. `hooks/useGroupFundActions.ts` — one new action, same pattern as every prior phase

`changeLoanAllocation(fundId, loanId, eventId, input: LoanAllocationChangeInput)`, added via the existing `runLoan` wrapper (built in Phase 4C, unmodified) — loads fund and loan fresh from Firestore, calls the existing `buildLoanAllocationChange` unmodified, commits through the existing outbox. **Idempotency note, stated precisely rather than assumed:** `buildLoanAllocationChange` writes no event document for this change (`mode: "none"`, empty events/entries) — its idempotency comes from the loan's own literal `version` expectation (`version: { kind: "expect", next: … }`), not from event-id reuse. The event id is still minted and threaded through for calling-convention consistency with every other action here, but it plays no functional role in this specific builder's own idempotency, unlike `addContribution`/`recordLoanRepayment`/etc.

### 2. `components/groupFunds/GroupLoanAllocationSection.tsx` (new)

Replaces Phase 4E's static "Participants and allocations" list (which only ever showed a flat history) with three clearly separated, labeled groups — requirement 9's own distinction, made structural rather than left to a date comparison the user has to do themselves:
- **Current** — `allocationFor(loan, today)` (existing, unmodified), each member's equal share of `loan.interestBearingPrincipal` (via `allocateEqually`, existing, unmodified — the exact same equal-split function `memberDuesFor` already uses, just applied to the principal figure instead of one month's installment) and this month's own installment due (`memberDuesFor`, existing, unmodified — the same function Phase 4F's member-dues section already relies on).
- **Scheduled for later** — every allocation whose `effectivePeriod` is still in the future, with its own approval metadata (who approved it, when, and any note) — visually and structurally separate from "Current," never merged into one list a user would have to parse by date.
- **Earlier** — every allocation the current one has already superseded, kept for the audit trail (requirement 6) rather than dropped once replaced.

A **"Propose an allocation change"** button (hidden once the loan is closed, mirroring the builder's own `loan_closed` refusal) opens the new sheet.

### 3. `components/groupFunds/GroupLoanAllocationChangeSheet.tsx` (new)

- **Effective month** (requirement 5, required): a stepper defaulting to the earliest month `appendGroupLoanAllocation` would actually accept (one month after the latest existing allocation, or the current month if later), with "previous month" disabled below that bound and "next month" disabled past the loan's own last scheduled installment — a UX convenience mirroring, not replacing, the builder's own `allocation_retroactive`/`allocation_not_after_previous`/`allocation_after_loan` checks.
- **Who shares the loan**: a member multi-select, defaulting to the *current* allocation's own `memberIds` already selected — requirement 10's own "preserve the existing convention unless explicitly changed" made structural: the organiser starts from what's already true and must actively deselect/select to propose a different split, never from a blank slate.
- Optional savings-per-member (shown only when the loan actually has a savings purpose, matching the builder's own `savings_invalid` precondition) and an optional note.
- **Pre-submit validation is the exact same pure call the builder makes internally**: `appendGroupLoanAllocation(loan, draft, currentPeriod)` — not a re-implementation, the literal same function `buildLoanAllocationChange` calls — so every one of its existing checks (retroactive, out-of-order, unchanged, out-of-loan-range, too-many-allocations, member eligibility via `loanMemberIssues`, savings validity) is already caught client-side with zero new validation logic written.
- **Explicit approval (requirement 4) is a real UI step, not a hidden default**: pressing "Review change" only shows a confirmation dialog (`appDialog.show`) summarizing who will share the loan and from when; `input.approved` is set to `true` only inside that dialog's own "Approve and save" button — there is no code path that calls `changeLoanAllocation` with `approved: true` any other way.
- A small preview card shows what the proposed split's installment share would look like for the chosen month, computed by feeding a draft loan (the real loan plus the proposed allocation appended, nothing else touched) through the existing `memberDuesFor` — a genuine reuse of the same pure function, not a parallel formula, and the draft object is local to this preview only (never submitted as-is).

## Allocation approval and effective-date behavior

| Requirement | How it's satisfied |
|---|---|
| 4 — explicit approval before applying | A confirmation dialog, separate from the form itself; `approved: true` only set inside its own confirm button. |
| 5 — effective month required for every change | The sheet has no path to submit without an `effectivePeriod` (a month is always selected, defaulting forward from the last one); `buildLoanAllocationChange` itself also requires it structurally (`LoanAllocationChangeInput.effectivePeriod` is not optional). |
| 7 — future dues use the allocation effective for that month | Already true before this phase (`allocationFor`/`memberDuesFor`'s own effective-dating, proven in Phase 4F's own tests: *"respects effective-dated allocations: an appended change never moves an earlier month's dues"*) — this phase adds no new resolver and changes nothing about how dues are computed; it only adds a UI to append a new allocation through the existing path. |
| 9 — current vs. scheduled, clearly distinguished | Three separate, labeled groups in `GroupLoanAllocationSection` (Current / Scheduled for later / Earlier) — a structural split, not a shared list sorted by date. |
| 10 — preserve the existing convention unless explicitly changed | The proposal sheet's member picker defaults to the *current* allocation's own members already selected. |

## Historical-data protection

- No code in this phase writes to `loan.schedule`, any `GroupFundEvent`, or any already-stored `GroupLoanAllocation` entry. `appendGroupLoanAllocation` (existing, unmodified) only ever *appends* — confirmed again by re-reading its body this phase: earlier entries are returned exactly as given, never mutated, never removed.
- The "Earlier" group in `GroupLoanAllocationSection` reads every past allocation back from the loan document exactly as stored — nothing is reconstructed, summarized away, or hidden once superseded.
- `firestore.rules`'s own `groupFundLoanAllocationUpdate` (unchanged, re-confirmed this phase) independently enforces append-only at the security-rule layer regardless of what any client sends — this phase relies on that existing enforcement rather than re-deriving a client-side guarantee of the same thing.

## Tests and results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| Allocation-specific + Group Loan/Group Fund suites (all unchanged this phase) | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanPrincipals.test.ts` | **7 files, 143/143 passed** |
| `buildLoanAllocationChange`'s own dedicated suite, located and re-run to confirm existing coverage | `npx vitest run shared/utils/groupLoanWrites.test.ts` | **32/32 passed**, unmodified |
| Full repository suite (first run) | `npx vitest run` | 692/693 files passed; one unrelated file (`scripts/readmodelSyncCore.test.ts`) failed |
| That file in isolation | `npx vitest run scripts/readmodelSyncCore.test.ts` | **45/45 passed** — confirming transient full-suite-run flakiness (the same class already seen twice earlier in this session, on two other unrelated files), not a regression from this phase |
| Full repository suite (clean rerun) | `npx vitest run` | **693/693 files, 9,629/9,629 passed** |

**No new test was added.** `buildLoanAllocationChange`'s own dedicated test file (`shared/utils/groupLoanWrites.test.ts`, 32 tests) already exists and was located, re-run, and confirmed passing unmodified — per the brief's own instruction to add tests only where existing coverage is insufficient, none was found to be missing. This phase's own new code (the section and the sheet) is UI-only and introduces no new pure logic of its own — every number and every validation it uses comes from an already-tested shared function (`allocationFor`, `memberDuesFor`, `allocateEqually`, `appendGroupLoanAllocation`), called directly, matching the same standing convention every prior UI phase in this epic has followed (no screen/component render-test harness exists in this repo).

## Files changed

| File | Change |
|---|---|
| `hooks/useGroupFundActions.ts` | +~15 lines: `changeLoanAllocation`, reusing the existing `runLoan` wrapper |
| `components/groupFunds/GroupLoanAllocationSection.tsx` | **New** |
| `components/groupFunds/GroupLoanAllocationChangeSheet.tsx` | **New** |
| `app/(app)/group-funds/[id]/loan.tsx` | Replaced the static "Participants and allocations" section (Phase 4E) with `GroupLoanAllocationSection`; added `allocating` state and the new sheet's render; removed the now-unused `memberName`/`allocationRow` leftovers from the replaced section |
| `docs/GROUP_LOAN_PHASE_4I.md` | **New**, this document |

## Limitations

1. **"Principal allocation" is a derived display figure, not a settable amount** — by the user's own explicit choice this phase (see the top section). An organiser cannot assign unequal principal shares between members through this UI; only *who* shares the loan can change, always equally.
2. **The effective-month stepper's upper bound is the loan's last scheduled installment** — a UX convenience bound, not a replacement for `allocation_after_loan`'s own authoritative check; if the schedule itself were ever shorter than expected for some other reason, the builder's own check remains the real gate.
3. No live end-to-end run against a deployed environment was performed — consistent with every prior phase, verified by inspection and type-checking, not a manual device/Expo-web session this turn.

## Manual QA still required

Per this project's standing convention (no automated screen-rendering harness):
1. Propose a change, confirm the approval dialog's summary text reads correctly, and confirm the new allocation appears under "Scheduled for later" (not "Current") until its effective month actually arrives.
2. Confirm a member who leaves the fund (or stops owing) between proposing and the effective month is handled sensibly — the eligible-member list is recomputed live against the chosen effective month, same as Phase 4D's own participant picker.
3. Confirm the "Current" section's principal-share and installment figures update correctly once a scheduled allocation's effective month is reached (no code change needed for this — `allocationFor`'s own effective-dating already handles it — but worth seeing it happen on a real device).
4. Confirm the button and sheet are both unavailable once the loan is closed.

**Stopping here, as instructed. Not starting another phase. Waiting for review.**
