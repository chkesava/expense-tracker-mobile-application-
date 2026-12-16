# Group Loan, Phase 3A: Firestore Persistence and Security

**Follows:** `GROUP_LOAN_IMPLEMENTATION_AUDIT.md`, `GROUP_LOAN_PHASE_1.md`, `GROUP_LOAN_PHASE_2.md`, `GROUP_LOAN_PHASE_2_1.md`, `GROUP_LOAN_PHASE_2_2.md`.

**Branch:** `feature/group-loan-phase-1` (provisional name). Phase 2.2 is committed at `527864dc`; this phase is uncommitted.

**Scope.** This phase wires the already-approved write builders (Phases 1–2.2) to Firestore and writes production security rules for the new `groupFundLoans` collection and the loan-carrying fields on existing collections. It does **not** touch Supabase, UI, navigation, or any existing loan calculation or accounting decision. No unrelated Group Fund rule or behaviour was refactored.

## Architecture inspected

Before writing anything, the existing Group Fund persistence and rules were re-read end to end:
- `services/groupFunds/groupFundStore.ts` — how `groupFunds`/`groupFundEvents`/`accountEntries` are loaded, cached (`getDocFromCache` first, falling back to `getDoc`), and written via `commitGroupFundWrite`.
- `shared/utils/groupFundWrites.ts` / `groupFundWritePlanToOps` — the pure write-plan-to-Firestore-ops translator already used generically for every Group Fund write kind; confirmed it already emits a loan-document op whenever `plan.loan` is set, so it needed **no changes** for loans to persist.
- `firestore.rules`, the `SPENDLY-684 Group Funds (epic SPENDLY-678)` section — the existing `groupFundShape`, `groupFundEventWellFormed`, `groupFundEventLinked`, `groupFundReversalMatches`, `groupFundMoneyUpdate`, `groupFundTotalsOk`, and the `goalMoneyClose` tolerance helper shared across the codebase's money rules.
- `firestore/groupFunds.rules.test.ts` — the existing 31-test emulator suite, used as the pattern for the new loan rules tests (fixtures, `assertSucceeds`/`assertFails`, `issuesOf()` for pure app-level refusals).
- `shared/utils/groupFundModel.rules.contract.test.ts` — the existing builders-vs-rules contract test; extended rather than duplicated.

## Files changed

| File | Change |
|---|---|
| `firestore.rules` | New `groupFundLoans/{loanId}` match block; `groupFundEventKinds()`/`groupFundEntrySources()` extended with the 3 loan event kinds and the disbursement entry source; `groupFundTotalsOk`, `groupFundShape`, `groupFundCreate`, `groupFundEventWellFormed`, `groupFundEventLinked`, `groupFundReversalMatches`, `groupFundMoneyUpdate` extended for loans; new `groupFundConfigUpdate`, `groupFundSplitOk`, `groupFundAdvanceCompanion`, `groupFundCorrectionCompanion`, `groupFundAdvanceHeldDelta`, and the full `groupFundLoan*` family of functions (`groupFundLoanPath`, `Shape`, `Create`, `Immutable`, `TotalsOk`, `EffectiveKind`, `Sign`, `PrincipalDelta`, `InterestDelta`, `DisbursedDelta`, `AdvancedDelta`, `AdvanceRepaidDelta`, `AdvanceCompanionAmount`, `MoneyUpdate`, `AllocationUpdate`, `CloseUpdate`, `ReopenUpdate`, `Update`) |
| `shared/types/groupFund.ts` | `loan_disbursement`/`organiser_advance`/`advance_repayment` merged into the single deployed `GROUP_FUND_EVENT_KINDS` list; `GROUP_FUND_LOAN_EVENT_KINDS` kept only as a `@deprecated` alias; `GroupFundEvent.correctedPrincipalPart`/`correctedInterestPart` added |
| `shared/utils/groupFundWrites.ts` | `payoutParts`'s `loanFields` type extended for the two corrected-part fields; `buildLoanRepaymentCorrection` now populates them; `buildPurposeTransfer` now tags `loanId` on both halves of a transfer touching a loan purpose |
| `services/groupFunds/groupFundStore.ts` | `newGroupFundLoanId(uid)` and `loadGroupFundLoan(uid, loanId)` added, following the existing per-collection id-mint and cache-first load pattern; `commitGroupFundWrite` needed no change |
| `firestore/groupFundLoans.rules.test.ts` | **New**, 33 tests against the emulator |
| `shared/utils/groupFundModel.rules.contract.test.ts` | Extended with a loan fixture and `buildLoanDisbursement` so the contract test also covers the new event/entry fields |
| `shared/utils/groupLoanAccounting.test.ts` | The Phase 2.1 "pending kinds" guard flipped to assert the loan kinds/sources **are** in the deployed lists |

No other file was touched. No Supabase migration, mapping, or `rm_client_apply` allowlist entry was added — out of scope for 3A, flagged below under Known limitations.

## Firestore document structure

`users/{uid}/groupFundLoans/{loanId}` (new collection, sibling of `groupFunds`/`groupFundEvents`):

```
{
  fundId, name, schemaVersion,
  purposeId, savingsPurposeId?, proceedsPurposeId?,
  mode: "total" | "per_member", principalPerMember?,
  sanctionedPrincipal, interestBearingPrincipal,    // both immutable after create
  annualRatePct, tenureMonths, firstPeriod, method, calcVersion,
  installment, schedule[],                          // immutable after create
  allocations: [{ effectivePeriod, memberIds, approvedAtMs, approvedBy }],  // append-only
  totals: { principalRepaid, interestPaid, outstanding,
            disbursedPrincipal?, advanced?, advanceRepaid? },
  status: "active" | "closed",
  reopenHistory?: [{ atMs, by, reason }],            // append-only
  version, lastEventId?, createdAtMs, createdAt, updatedAt,
}
```

`groupFunds/{fundId}` gains one field: `activeLoanId: string | null` (the fund's one active loan, or null once closed), written only through the existing config-style literal-`version` path.

`groupFundEvents/{eventId}` gains the fields already typed in Phase 2/2.1/3A: `loanId`, `principalPart`, `interestPart`, `correctionOf`, `correctedPrincipalPart`, `correctedInterestPart`.

`accountEntries` gains one new `source`: `group_fund_loan_disbursement`.

## Write execution flow

Unchanged from the existing Group Fund pattern, confirmed to need no new code:
1. A builder (`buildCreateGroupLoan`, `buildLoanDisbursement`, `buildLoanRepayment`, `buildChangeLoanAllocation`, `buildCloseGroupLoan`, `buildReopenGroupLoan`, `buildLoanRepaymentCorrection`, the organiser-advance builders) returns a pure `GroupLoanWritePlan` (`{ ok, plan | issues }`), exactly like every other Group Fund write.
2. `groupFundWritePlanToOps` turns the plan into a flat list of Firestore ops (`groupFunds`, `groupFundEvents`, `accountEntries`, and now `groupFundLoans`, writing `plan.loan` generically whenever it's set).
3. `commitGroupFundWrite` batches those ops into one `writeBatch` and commits them atomically, the same as any other Group Fund mutation — Firestore's own batch atomicity is what gives "all writes in the plan land together or none do."

No new persistence code was needed beyond the two `groupFundStore.ts` helpers (id mint + load), because the generic op translator already handled the new document kind.

## Security rules implemented

- **Three-way principal invariant:** `groupFundLoanShape` enforces `0 < interestBearingPrincipal <= sanctionedPrincipal + 0.005` at every write; `groupFundLoanImmutable` blocks any later write from touching `sanctionedPrincipal`, `interestBearingPrincipal`, or `schedule` (plus `fundId`, `purposeId`-family, `mode`, rate/tenure/method fields) — a cheap `changed.hasAny([...])` membership check against `diff().affectedKeys()`, not a deep field-by-field comparison.
- **`totals.outstanding == interestBearingPrincipal - principalRepaid`**, checked unconditionally in `groupFundLoanTotalsOk` regardless of which write path produced the totals — this is the global backstop that substitutes for an exact per-event delta check in the two paths rules can't afford to validate exactly (see Known limitations).
- **`disbursedPrincipal <= sanctionedPrincipal`** and **`advanceRepaid <= advanced`**, both in `groupFundLoanTotalsOk`, both non-negative.
- **Reopen history:** `groupFundLoanReopenUpdate` requires exactly one new `reopenHistory` entry per write (size `n+1`, the first `n` unchanged), `by == request.auth.uid`, and `reason` 1–500 characters.
- **Allocation history:** `groupFundLoanAllocationUpdate` requires exactly one new entry, `approvedBy == request.auth.uid`, and a read-free check that the entry immediately before the new one is unchanged (partial, not full, immutability — see Known limitations).
- **Owner-only access:** the `groupFundLoans/{loanId}` match block is `allow read, create, update: if isOwner(uid)` (matching every other per-user Group Fund collection); `allow delete: if false`.
- **Bidirectional create link:** `groupFundLoanCreate` requires `getAfter(groupFunds/{fundId}).activeLoanId == loanId` in the same batch, so a loan document can't be created without the fund simultaneously pointing at it.
- **`activeLoanId` transitions:** `groupFundConfigUpdate` allows only null→non-null or non-null→null, never a direct switch between two different loan ids, and requires the target loan to exist when setting non-null.
- **New event kinds and entry source** (`loan_disbursement`, `organiser_advance`, `advance_repayment`, `group_fund_loan_disbursement`) are now in the deployed `groupFundEventKinds()`/`groupFundEntrySources()` lists (previously typed but rejected by rules since Phase 2.1).
- **Disbursement's held-money accounting** is folded into the existing `groupFundHeldDelta`/`groupFundMoneyUpdate` functions used for every fund-level event, not a parallel calculation.
- **Loan-purpose transfers require a reason:** `groupFundEventWellFormed` refuses a `transfer_out`/`transfer_in` event tagged with a `loanId` unless its `note` is non-empty, so a purpose transfer can't silently move money out of a loan's dedicated purposes.
- **Closed-loan repayment corrections** are self-contained at the event level: the new payout's `correctedPrincipalPart`/`correctedInterestPart` are checked against its companion reversal's actual split (`groupFundCorrectionCompanion`), and `groupFundLoanMoneyUpdate` nets the loan's `principalRepaid`/`interestPaid` deltas directly off those fields — zero extra document reads.

## Atomicity and access-limit validation

Validated against the Firestore emulator (not just reasoned about):
- A disbursement, a loan creation, an allocation change, a closure, and a straightforward (organiser-advance-free) repayment were each confirmed, via `assertSucceeds`/`assertFails`, to be accepted or refused as a whole batch — there is no code path where a batch's fund/event/entry/loan writes land partially, because Firestore's own `writeBatch` guarantees that; rules can only accept or refuse the batch in full.
- Two specific multi-document companion write batches — **an organiser advance paired with its repayment event**, and **a closed-loan repayment correction paired with its reversal** — were found, through extensive isolated bisection against the emulator, to exceed its rule-evaluation budget ("maximum of 1000 expressions to evaluate") even in a minimal, otherwise-correct reproduction. This is a hard constraint of the emulator's (and, by extension, production's) rule evaluator, not a bug in the rules logic itself. See Known limitations.
- Purpose transfers touching a loan purpose, and the account-entry/account-activity leg of a disbursement, were both confirmed atomic and correctly refused when the reason is missing.

## Tests and exact results

| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupFundModel.rules.contract.test.ts` | **6 passed** |
| `npx vitest run shared/utils/groupFund shared/utils/groupLoan shared/utils/groupFunds.qa.test.ts services/groupFunds lib/groupFundReads.test.ts shared/utils/whatIfLoan.test.ts shared/utils/netWorth.test.ts shared/utils/runway` | 29 files, **382 passed** |
| `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts"` (full rules suite, all 43 files, including the new `groupFundLoans.rules.test.ts` alongside the unmodified `groupFunds.rules.test.ts`) | **43 files passed, 773 passed, 1 skipped (774)** |
| `npx tsc -p tsconfig.json --noEmit` | **exit 0**, no errors |
| `npx vitest run` (full repository suite) | **687 files passed / 2 failed (689)**, **9,575 passed / 2 failed (9,577)** — the 2 failures are pre-existing, unrelated performance-timing benchmarks in `shared/features/salary/salary.qa.test.ts` and `shared/features/salary/utils/detectSalary.test.ts` ("processes N transactions in under Xms"), not touched by this phase and not Group-Fund-related |

Within `firestore/groupFundLoans.rules.test.ts` specifically (33 tests):
- **Passing (31):** loan creation (5), frozen principals/schedule (3), disbursement, allocation changes (3), closing (refuse-while-outstanding + close-and-clear-pointer), reopening, purpose transfers requiring a reason (2), account entry/activity regression, concurrency, event-kinds-deployed.
- **`assertFails` by design, documenting a real limitation (2):** the organiser-advance companion write and the closed-loan correction write are each asserted to currently fail against the emulator — not because the rules are wrong, but because the batch exceeds the evaluation budget. Both carry an explicit `KNOWN LIMITATION (docs/GROUP_LOAN_PHASE_3A.md)` comment.
- **Skipped (1):** a correction-while-a-different-loan-is-active variant of the same budget-limited case, skipped with a comment pointing at the same limitation.

One additional test (`closes a fully repaid loan and clears the fund's pointer`) was observed, during development, to intermittently hit the same 1000-expression ceiling on some runs; it passed stably across the final two consecutive full-suite runs and is left un-skipped (not forced green) so CI keeps surfacing it if the flakiness returns.

## Known limitations

1. **Organiser-advance repayments and closed-loan repayment corrections are not currently deployable.** Their write batches genuinely exceed the Firestore emulator's rule-evaluation budget, confirmed in fully minimal isolation after exhausting plausible optimizations (see the "Problem Solving" discoveries below). **These two write paths must stay disabled in the app** — no UI or caller should invoke `buildLoanRepaymentCorrection`'s companion write or the organiser-advance builders' companion write against production until this is resolved, per the explicit instruction not to enable a loan write path before its security rules are tested.
2. **`allocations` and `reopenHistory` are only partially immutable under rules.** Firestore Rules CEL does not support `list + list` concatenation, so full prefix-equality of the history list can't be checked without reading and comparing the whole list. The rules check size (+1) and that the entry immediately before the new one is unchanged, which prevents the common mistakes (dropping or rewriting history) but does not prove the full list's earlier entries are byte-identical to what was last accepted.
3. **`schedule` is validated shallowly** at creation (list, correct size, not deep row-by-row), matching the existing precedent for `purposes`/`members` validation elsewhere in the same rules file.
4. **`totals.advanced`/`totals.advanceRepaid` are not exactly cross-checked** against the triggering event in `groupFundLoanMoneyUpdate` — every attempt to add an exact check, even read-free, measured over budget. They rely solely on the global bound in `groupFundLoanTotalsOk` (`advanceRepaid <= advanced`, both non-negative), the same looser standard the existing fund-level rule already applies to its own totals buckets (only the aggregate `held` is exactly reconciled, not each bucket).
5. **Supabase/read-model dual-write is not implemented for loans** (`groupFundLoans` has no `TableSpec`, migration, RLS, or `rm_client_apply` entry yet) — explicitly out of scope for 3A; required before this feature can ship per the repository's dual-write rule.
6. **No UI or navigation** — also explicitly out of scope for 3A.

Noteworthy, permanently useful discoveries from the budget investigation (recorded here for any future Firestore rules work in this codebase): `let` bindings in rules are always eagerly evaluated even inside a branch that would otherwise short-circuit past them; `list + list` is an unsupported CEL operation in Firestore rules; and moving incremental logic into the body of an already-defined function is measurably cheaper than adding the equivalent logic at that function's call site, even at identical token count and with zero extra document reads.

## Confirmation of what remains for Phase 3B

Not started, and explicitly deferred:
- Resolving the organiser-advance and repayment-correction rule-budget limitation (either by further optimization or an architecture change, e.g. splitting the companion write across two sequential batches), and only then enabling those two write paths.
- Supabase read-model integration for `groupFundLoans` (migration, RLS, `rm_client_apply` allowlist, purge, sync/parity coverage) per the repository's mandatory dual-write rule.
- UI and navigation for creating, viewing, disbursing, repaying, and closing a group loan.
- Jira ticketing (still Q1 from Phase 2.1/2.2).

**Stopping here, as instructed. Phase 3B has not been started and will not begin without explicit review and approval of this phase.**
