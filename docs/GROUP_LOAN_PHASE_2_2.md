# Group Loan, Phase 2.2: Final Accounting Decisions

**Follows:** `GROUP_LOAN_IMPLEMENTATION_AUDIT.md`, `GROUP_LOAN_PHASE_1.md`, `GROUP_LOAN_PHASE_2.md`, `GROUP_LOAN_PHASE_2_1.md`.

**Branch:** `feature/group-loan-phase-1` (provisional name). Phase 2.1 is committed at `c02ab661`; this phase is uncommitted.

**Phase 3 has NOT been started.** There are no Firestore store changes, no rules, no indexes, no Supabase work, no UI and no navigation. Firestore stays the authoritative write backend; this phase changes only pure types, maths and write plans.

## Decision 1: sanctioned vs disbursed vs interest-bearing principal

**The three values:**

| Value | Where it lives | Set by |
|---|---|---|
| `sanctionedPrincipal` | loan document (fixed at creation) | `per_member`: `principalPerMember × participants` (exact, in paise); `total`: the group amount |
| `disbursedPrincipal` | loan `totals.disbursedPrincipal` (renamed from 2.1's `totals.disbursed`) | only the `loan_disbursement` event (`buildLoanDisbursement`) and its reversal |
| `interestBearingPrincipal` | loan document (fixed at creation) | **entered explicitly** by the organiser (`CreateGroupLoanInput.interestBearingPrincipal`, required) |

The loan document's single `principal` field (Phases 1–2.1) is **replaced** by `sanctionedPrincipal` + `interestBearingPrincipal`. Nothing has been persisted yet, so no data migration is needed.

**How each is used:**

| Use | Uses |
|---|---|
| Amortization schedule and EMI (`projectGroupLoan` → `projectGroupLoanSchedule`) | `interestBearingPrincipal` |
| `totals.outstanding` at creation (`emptyGroupLoanTotals`) | `interestBearingPrincipal` |
| Repayment check `principal ≤ outstanding` (`validateGroupLoanRepayment`) | outstanding, from `interestBearingPrincipal` |
| Closure (`outstanding == 0`) | the same |
| Rebuild and reconcile (`rebuildGroupLoanTotals`, `reconcileGroupLoan`) | `interestBearingPrincipal − principalRepaid` |
| Disbursement upper bound (`exceeds_principal`) | `sanctionedPrincipal` |

**Validation** (`validateInterestBearingPrincipal`):
- a valid positive amount with no more than 2 decimals (`interest_bearing_invalid`);
- no more than the sanctioned principal (`interest_bearing_exceeds_sanctioned`);
- small enough to pay off early is still refused by the schedule checks (`principal_too_small`).

**Never assumed:**
- **Sanctioned and disbursed are independent.** A disbursement may be any amount up to the sanctioned principal.
- **A disbursement never touches the interest-bearing principal.** Its plan writes only `totals.disbursedPrincipal` and `lastEventId`. The schedule, outstanding and interest-bearing principal are unchanged (tested).

**Changing it after activation:**
- No builder writes `sanctionedPrincipal`, `interestBearingPrincipal` or `schedule` after creation:
  - a fund edit never writes the loan document;
  - an allocation change writes only `allocations`;
  - every other loan write changes only totals, status or history.
- So **no ordinary edit path exists**. Phase 3 rules must keep these fields immutable.
- A change would mean re-basing the schedule. That is restructuring, which is out of release 1, so it is **not built**.
- **Proposed workflow (needs approval):** an approved, reasoned "principal correction" on a reopened loan. It would keep the old schedule in a `scheduleHistory` entry with the reason, the approver and the effective installment, then append a new schedule from that installment.

**Example (tested):**
- The bank sanctions ₹1,20,000 and ₹1,00,000 arrives. The organiser chooses ₹1,00,000.
- Schedule on ₹1,00,000 at 12 % over 12 months gives an EMI of ₹8,884.88; the first row opens at ₹1,00,000 and outstanding is ₹1,00,000.
- The disbursement records `disbursedPrincipal` ₹1,00,000.
- Repaying ₹1,00,000 of principal closes the loan. The ₹20,000 of the sanctioned amount that was never received isn't owed.

## Decision 2: "Owed to you by group funds" in personal net worth

**Formulas:**
```
outstandingAdvance(loan) = max(0, totals.advanced − totals.advanceRepaid)      // groupLoanAdvanceOwed
groupFundAdvancesOwed    = Σ over loans (open and closed) outstandingAdvance    // totalGroupLoanAdvancesOwed
```
These come from the loans' **stored** totals, never re-added from events (the same rule as `totals.held`).

**Net worth** (`composeNetWorth`, `shared/utils/netWorth.ts`):
- New optional input `groupFundAdvancesOwed?: number | null`:
  - omitted = 0;
  - `null` = the loans couldn't load. It is then left out and `groupFundAdvancesUnknown: true` is set, never silently 0.
- New outputs `groupFundAdvanceAssets` (the asset line, never below 0) and `groupFundAdvancesUnknown`.
- `totalAssets += groupFundAdvanceAssets`.

**No double counting.** The advance left the bank account when the bank was paid, and `groupFundHeld` has already dropped back to what the group holds. So the receivable is counted exactly once. Tested across the whole life of an advance, net worth stays at ₹50,000:

| Stage | Account | Held (liability) | Owed to you (asset) | Net worth |
|---|---|---|---|---|
| Before: ₹50k own + ₹7k dues | 57,000 | 7,000 | 0 | 50,000 |
| Bank repaid ₹10k (₹3k advance) | 47,000 | 0 | 3,000 | 50,000 |
| Members pay ₹3k more | 50,000 | 3,000 | 3,000 | 50,000 |
| Group pays the advance back | 50,000 | 0 | 0 | 50,000 |

Without the new line, the second row would have shown a false ₹3,000 loss.

**Runway** (`buildRunwaySources`):
- The architecture supports this through the existing `receivable` kind, an *expected inflow* that is **not counted** by default.
- "Owed to you by group funds" is listed there (refId `groupFundAdvances`) and isn't treated as spendable. `liquidTotal` is unchanged, which is tested.
- When the group pays the advance back, the held-for-others deduction shrinks instead.

**Non-loan behaviour:** with the input omitted or 0, `composeNetWorth` and `buildRunwaySources` give **identical** results to before, apart from the two new fields (0 / false).
- Tested with `toEqual` against the omitted case.
- All existing net-worth, runway, Group Fund net-worth, baseline and snapshot suites pass unmodified.

**Not wired yet:**
- The callers (`hooks/useUnifiedNetWorth.ts`, `scripts/lib/snapshotDailyCore.ts`, `shared/utils/financialBaseline.ts`) don't pass the input yet, because loans aren't readable until Phase 3. So today the line is always 0.
- **Advances must not be exposed in the UI before Phase 3 wires this input,** and treats `groupFundAdvancesUnknown` like `groupFundsHeldUnknown` (including the net-worth-history snapshot blockers).

## Decision 3: a group loan is not a personal liability
- **No input from a loan's outstanding principal reaches net worth.** `composeNetWorth` has no loan-principal input. `totalGroupLoanAdvancesOwed` deliberately reads only `advanced` and `advanceRepaid`.
- The organiser's personal liabilities stay exactly as they were: card dues, overdraft, Borrowings and held-for-others.
- No guarantee or co-borrower concept was added.
- The loan's liability lives only in the loan document (`totals.outstanding`) inside the Group Fund domain.
- **Tested:** a ₹4,80,000 outstanding group loan leaves `totalLiabilities`, `borrowingLiabilities` and net worth unchanged.

## Decision 4: reopen reason
`buildReopenGroupLoan(ctx, fund, loan, { approved, reason })`:
- **The reason is required.** It is trimmed, internal whitespace is collapsed (`cleanGroupFundText`), and it may be at most 500 characters (`GROUP_LOAN_LIMITS.reopenReasonMax`).
  - Missing, non-string, empty or whitespace-only → `reason_required`.
  - Over 500 → `note_too_long`.
- **It is kept on record** by appending `{ atMs, by: uid, reason }` to `loan.reopenHistory`. That list is append-only: earlier reopens are kept, which is tested across two reopens. `reopenedAtMs` still holds the latest reopen.
- The literal loan version stops two devices from losing each other's entry.
- **Unchanged:** the explicit `approved: true` requirement, and the refusal while another loan is active (`loan_active_exists`).

## Files changed
| File | Change |
|---|---|
| `shared/types/groupFundLoan.ts` | `GroupLoan.principal` → `sanctionedPrincipal` + `interestBearingPrincipal`; `GroupLoanTermsInput.interestBearingPrincipal` (required); `totals.disbursed` → `totals.disbursedPrincipal`; `reopenHistory` + `GroupLoanReopenRecord`; `GROUP_LOAN_LIMITS.reopenReasonMax` |
| `shared/utils/groupLoanMath.ts` | `groupLoanPrincipal` returns `sanctionedPrincipal`; `validateInterestBearingPrincipal`; `projectGroupLoan` schedules on the interest-bearing principal and returns both; rebuild/reconcile use the interest-bearing principal; funding totals use `disbursedPrincipal`; `groupLoanAdvanceOwed`, `totalGroupLoanAdvancesOwed`; 2 new issues |
| `shared/utils/groupFundWrites.ts` | `CreateGroupLoanInput.interestBearingPrincipal`; the loan document stores both principals; disbursement bounded by the sanctioned principal and writing `totals.disbursedPrincipal`; disbursement undo key; `buildReopenGroupLoan` reason and history |
| `shared/utils/groupFundModel.ts` | `reason_required` issue |
| `shared/utils/groupFundMessages.ts` | Wording for `reason_required`, `interest_bearing_invalid`, `interest_bearing_exceeds_sanctioned` |
| `shared/utils/netWorth.ts` | `groupFundAdvancesOwed` input; `groupFundAdvanceAssets` and `groupFundAdvancesUnknown` outputs; added to `totalAssets` |
| `shared/utils/runwaySources.ts` | "Owed to you by group funds" as an uncounted `receivable` |
| `shared/utils/groupLoanMath.test.ts` | Renames; 2 new tests (schedule on the interest-bearing principal; its validation) |
| `shared/utils/groupLoanWrites.test.ts` | Fixtures and expectations for the renamed fields |
| `shared/utils/groupLoanAccounting.test.ts` | Fixtures for the renamed fields; reopen calls pass a reason and expect the history |
| `shared/utils/groupLoanPrincipals.test.ts` | **New**, 11 tests (Decisions 1 and 4) |
| `shared/utils/groupLoanNetWorth.test.ts` | **New**, 10 tests (Decisions 2 and 3) |
| `docs/GROUP_LOAN_PHASE_2_2.md` | **New**, this document |

## Data, type and model changes (for Phase 3)
| Store | Change |
|---|---|
| `groupFundLoans/{id}` (not yet persisted) | `sanctionedPrincipal`, `interestBearingPrincipal` (both immutable after create); no `principal` field; `totals.disbursedPrincipal` (increment only via a disbursement or its undo); `reopenHistory[]` (append-only, each `{atMs, by, reason}`, reason 1–500 characters) |
| Firestore rules (Phase 3) | Immutable principals and schedule; `0 < interestBearingPrincipal ≤ sanctionedPrincipal`; `totals.outstanding == interestBearingPrincipal − principalRepaid`; `disbursedPrincipal ≤ sanctionedPrincipal`; reopen must append exactly one history entry with `by == auth.uid` and a non-empty reason |
| Supabase (Phase 3) | `group_fund_loans` keeps the totals and the principals in `doc` (no SQL arithmetic) |
| Net worth | `NetWorthTotals` gains `groupFundAdvanceAssets` and `groupFundAdvancesUnknown` (additive) |

## Tests executed
| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanPrincipals.test.ts shared/utils/groupLoanNetWorth.test.ts` | **21 passed** |
| `npx vitest run shared/utils/groupLoan` (all loan suites) | **88 passed** before the two new files were added; included in the run below |
| `npx vitest run shared/utils/groupLoan shared/utils/groupFund shared/utils/groupFunds.qa.test.ts services/groupFunds lib/groupFundReads.test.ts shared/utils/whatIfLoan.test.ts shared/utils/accountBalance.test.ts shared/utils/netWorth shared/utils/runway shared/utils/rebuildReference.test.ts scripts/retiredSummaries.test.ts scripts/snapshotDailyCore.test.ts shared/utils/financialBaseline` | 36 files, **497 passed** |
| `npm run typecheck:shared` | passed, no errors |
| `npx vitest run` (full suite) | 689 files, **9,577 passed**, 0 failed |
| `npx tsc -p tsconfig.json --noEmit` | **exit 0**, no errors |

**Existing suites unmodified and passing:**
- the Group Fund suites, including the rules contract test;
- `netWorth.test.ts`, `groupFundNetWorth.test.ts`, `runwaySources.test.ts` and the other runway suites;
- `rebuildReference`, `retiredSummaries`, `snapshotDailyCore`, `financialBaseline`.

**Not run:** `npm run test:rules`. `firestore.rules` is unchanged.

## Unresolved issues
1. **Changing the interest-bearing principal after creation** has no workflow, by design. The proposed reasoned, history-keeping correction needs approval (Decision 1).
2. **The net-worth input isn't wired** to real loan data until Phase 3. Until then the asset line is 0, so **advances must stay hidden**. Phase 3 must also feed `groupFundAdvancesUnknown` into the history snapshot blockers.
3. **Carried from Phase 2.1:**
   - none of the loan writes are accepted by production rules yet;
   - the two-event plans need companion-event rules;
   - interest allocation policy (Q3);
   - backfilled loan dues;
   - the purpose budget (about 6 loans per fund);
   - Jira (Q1).

**Phase 3 status: not started.**
