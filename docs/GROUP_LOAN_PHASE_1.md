# Group Loan, Phase 1: Data Model and Calculation Engine

**Follows:** `docs/GROUP_LOAN_IMPLEMENTATION_AUDIT.md` (Phase 0).

**Branch:** `feature/group-loan-phase-1`, cut from `main` at `746f30f7`. This is a provisional name because there is no Jira key yet; rename it to `feature/SPENDLY-<key>-…` once the epic exists.

**Scope:** types and pure maths only.
- No Firestore, rules, Supabase, write builders, account balances, UI or jobs.
- No existing file was modified.
- Group Fund behaviour is unchanged.

## Files

| File | Status | Purpose |
|---|---|---|
| `shared/types/groupFundLoan.ts` | new | Loan types, persisted enums, limits, calculation version |
| `shared/utils/groupLoanMath.ts` | new | Principal, projection, allocation, repayment helpers, rebuild and reconcile |
| `shared/utils/groupLoanMath.test.ts` | new | 33 tests |
| `docs/GROUP_LOAN_PHASE_1.md` | new | This document |

**Reused, unchanged:**
- `roundMoney` (`money.ts`);
- `isValidMonthKey`, `shiftMonthKey` (`dates.ts`);
- `validatePositiveAmount` (`goalModel.ts`, the same amount rule Group Funds uses);
- `isSafeKey` (`groupFundModel.ts`);
- the `GroupFundDifference` type (`groupFundMath.ts`).

## Types (`shared/types/groupFundLoan.ts`)

| Type | Responsibility |
|---|---|
| `GROUP_LOAN_MODES` (`per_member` / `total`) | How the principal was entered. Persisted ids, append-only. |
| `GROUP_LOAN_STATUSES` (`active` / `closed`) | One active loan per fund. The rule is enforced in Phase 2–3. |
| `GROUP_LOAN_METHODS` (`reducing_monthly`) | The only method in release 1 |
| `GROUP_LOAN_CALC_VERSION = 1` | Pins the rounding rules that produced a stored schedule |
| `GROUP_LOAN_LIMITS` | Amount ≤ 999,999,999; tenure ≤ 120; rate 0–36 %, up to 4 decimals; ≤ 200 participants; ≤ 50 allocations; note ≤ 500 characters |
| `GroupLoanTermsInput` | What the user enters: mode, per-member or group principal, participant count, rate, tenure, first installment month |
| `GroupLoanScheduleRow` | One projected installment: number, period, opening, interest, principal, payment, closing. A projection, never proof of payment. |
| `GroupLoanAllocation` | An approved, effective-dated split: `effectivePeriod`, `memberIds`, optional `savingsPerMember`, `approvedAtMs`, `approvedBy`, `note` |
| `GroupLoanTotals` | Stored running totals built only from actual repayments: `principalRepaid`, `interestPaid`, `outstanding` |
| `GroupLoan` | The future `groupFundLoans/{id}` document: terms, `calcVersion`, `installment`, frozen `schedule`, append-only `allocations`, `totals`, purpose links. Not persisted yet. |
| `GroupLoanRepaymentFields` | `loanId`, `principalPart`, `interestPart`. A repayment payout and its reversal will carry these (added to `GroupFundEvent` in Phase 2). |
| `GroupLoanEventLike` | The parts of a Group Fund event the loan maths reads, so Phase 1 needs no change to `GroupFundEvent` |
| `GroupLoanRepaymentSplit` | An actual repayment's amount, principal and interest |

## Formulas

**A. Principal (`groupLoanPrincipal`)**
- Per member: `principal = principalPerMember × participantCount`, computed in whole paise so the result is exact.
- Total group: `principal = groupPrincipal`.

**B. Projection (`projectGroupLoanSchedule`, `projectGroupLoan`)**
```
r   = annualRatePct / 12 / 100
EMI = P·r·(1+r)^n / ((1+r)^n − 1)     (r > 0)
EMI = P / n                           (r = 0)
installment = EMI rounded to the paisa
row i (0-based), due in firstPeriod + i months:
  interest  = round(opening × r)
  principal = min(opening, max(0, installment − interest))   rows before the last
  principal = opening                                        last row
  payment   = interest + principal
  closing   = opening − principal
```

What this guarantees:
- the last row's closing balance is 0;
- the principal column adds up to P exactly;
- every row satisfies `payment = interest + principal`;
- total payment = P + total interest.

**C. Equal allocation (`allocateEqually`)**
- Each member gets `floor(totalPaise / n)` paise.
- The leftover `totalPaise mod n` paise go one each to the first members in sorted id order.
- The members' dues add up to the installment exactly.
- The result is the same whatever order the ids arrive in.

**D. Effective-dated allocation (`allocationFor`, `memberDuesFor`)**
- `allocationFor` returns the allocation with the latest `effectivePeriod` on or before the month. On a tie, the later entry wins.
- `memberDuesFor(loan, period)` splits that month's frozen schedule-row payment across that month's allocation. The final month therefore splits its own residue too.
- Savings are reported separately and are never part of the dues.

**E. Actual repayments**
- `validateGroupLoanRepayment(split, outstanding)` checks the user-entered split:
  - the amount is valid;
  - both parts are at least 0 with no more than 2 decimals;
  - principal + interest = amount, to the paisa;
  - principal ≤ outstanding.
  - Interest-only payments are allowed.
- `splitFromInterest(amount, interest, outstanding)` returns principal = amount − interest, for when the user enters the bank's interest figure.
- `applyGroupLoanRepayment(totals, split, ±1)` moves the totals for one repayment, or undoes it when the sign is −1.
- `compareScheduleToActual(loan, events)` lists each projected month beside the actual repayments for that month:
  - partial and multiple repayments in a month are summed;
  - `variance = actual − projected`;
  - a month with nothing recorded shows 0 and is never assumed paid;
  - repayments outside the schedule are listed separately.

**F. Rebuild and reconcile**
- `rebuildGroupLoanTotals(events, loan)` adds up the history:
  - a `payout` with this `loanId` and a valid split counts;
  - a reversal of such a payout negates exactly what the original did, in the original's month;
  - if the reversal carries no split, the original's split is used;
  - contributions, plain payouts and other loans' events are ignored;
  - anything that can't be counted is listed in `invalidEventIds`, never guessed: a bad split, an unknown target, a second undo of the same repayment, or a copied split that doesn't match the original.
- `reconcileGroupLoan(loan, events)` reports:
  - any stored total that differs from the rebuild;
  - `totals.outstanding.belowZero` when the history repays more principal than was borrowed;
  - `events.<id>` for each event that couldn't be counted.
  - An empty result means the stored totals match the history exactly.

**Signature note:** the brief named this function `rebuildGroupLoanTotals(events)`. It also takes `loan` (its `id` and `principal`): `id` picks out this loan's events from the fund history, and `principal` is needed to derive `outstanding`.

## Rounding strategy
- Every loop and sum works in whole paise (integers). Rupee values come out as `paise / 100`, and inputs go in through `roundMoney`, the existing money helper.
- The installment is the EMI rounded to the paisa (`roundMoney`).
- Each row's interest is rounded to the paisa from that row's opening balance.
- The final row takes whatever principal is left, so its payment absorbs every rounding difference.
- **Why the rate cap is 36 %:**
  - Rounding the EMI compounds to about `0.005·((1+r)^n − 1)/r` in the final row.
  - Measured on this code at 120 months:

    | Rate | Last row vs EMI |
    |---|---|
    | 12 % | ₹0.67 |
    | 24 % | ₹0.65 |
    | 36 % | ₹1.98 (worst-case bound ≈ ₹5.6) |
    | 100 % | **₹917** |

  - Above roughly 36 % the last-row difference stops being a rounding residue, so the cap is **36 %** for release 1, with a test bounding the residue at the cap.
- **Minimum principal:** at least ₹1 of principal per installment (`principal ≥ tenureMonths`). Below that, the rounded installment could pay the loan off before the final row.
- **Kept separate from What-If:**
  - `simulateWhatIfLoan` (`whatIfLoan.ts`) uses the same reducing-balance approach, but it starts one period after `startDate` and serves a different feature.
  - Sharing a kernel would let a What-If change move a frozen loan schedule, so Group Loans has its own implementation, pinned by `calcVersion`.
  - What-If is untouched.

## Allocation strategy
- **Equal shares:** the installment is split equally, to the paisa, with the remainder going to members in sorted id order.
- **The first allocation (`initialGroupLoanAllocation`):**
  - starts in the loan's first installment month;
  - lists exactly `participantCount` members;
  - is stored with its member ids sorted.
- **A change (`appendGroupLoanAllocation`) is append-only.** It must:
  - be approved (`approvedAtMs` and `approvedBy`);
  - start after the latest existing allocation;
  - start no earlier than the current month, so no past month's dues change;
  - start no later than the last scheduled month;
  - actually change who shares the loan or the savings amount.
  - A change to a closed loan is refused, and the existing allocations are returned untouched.
- **What a change never touches:**
  - the bank schedule (`schedule`);
  - the principal.
  - A membership change only changes how future months' installments are shared.
- Equal allocation is a calculation convention, not a statement of legal liability.

## Validation rules (`GroupLoanIssue`)
| Area | Rule | Issue |
|---|---|---|
| Mode | `per_member` or `total` | `mode_invalid` |
| Principal | finite, > 0, ≤ 999,999,999, at most 2 decimals; per-member total also ≤ the bound | `principal_invalid`, `principal_not_positive`, `principal_too_large`, `principal_too_precise` |
| Principal | ≥ ₹1 per installment | `principal_too_small` |
| Participants | whole number 1–200 | `participants_invalid` |
| Participants | the first allocation lists exactly `participantCount` members | `participants_mismatch` |
| Rate | 0–36 %, at most 4 decimals | `rate_invalid` |
| Tenure | whole number 1–120 | `tenure_invalid` |
| Months | `YYYY-MM` | `period_invalid` |
| Members | non-empty, unique, safe ids (`[A-Za-z0-9_-]{1,64}`), ≤ 200 | `members_required`, `member_duplicate`, `member_invalid`, `too_many_members` |
| Allocation | approved; savings are a valid amount; note ≤ 500 characters | `approval_required`, `savings_invalid`, `note_too_long` |
| Allocation change | see the allocation strategy above | `allocation_must_start_loan`, `allocation_not_after_previous`, `allocation_retroactive`, `allocation_after_loan`, `allocation_unchanged`, `too_many_allocations`, `loan_closed` |
| Repayment | amount valid; parts at least 0 with 2 decimals; parts sum to the amount; principal ≤ outstanding | `amount_*`, `split_invalid`, `split_mismatch`, `exceeds_outstanding` |

## Test coverage (`shared/utils/groupLoanMath.test.ts`, 33 tests)

| # | Requirement | Where |
|---|---|---|
| 1 | Zero-interest loan | `projectGroupLoanSchedule` › zero interest |
| 2 | Normal reducing-balance loan (₹1,00,000 at 12 % for 12 months gives an EMI of ₹8,884.88, row 1 interest ₹1,000, row 2 interest from the reduced balance) | › reducing balance |
| 3 | Per Member principal | `groupLoanPrincipal`, `projectGroupLoan` |
| 4 | Total Group principal | `groupLoanPrincipal` |
| 5 | First installment month, across a year end | › first installment month |
| 6 | Final outstanding = 0 | › invariants over 7 loans, including the limits |
| 7 | Total principal = original principal | same |
| 8 | Rounding residue in the final installment (also bounded at the caps) | › only the final installment differs |
| 9 | Equal allocation | `allocateEqually` |
| 10 | Deterministic remainder | `allocateEqually` › sorted id, input order |
| 11 | Effective-dated lookup | › allocationFor, memberDuesFor |
| 12 | Historical allocations preserved | › appended change leaves earlier months exactly as they were (input not mutated) |
| 13 | Partial actual repayments | rebuild › partial repayments; compare › month by month |
| 14 | Reversal calculations | rebuild › reversal negates exactly; compare › undo nets out in the original month |
| 15 | Reconciliation | reconcile › match, drift, over-repayment, uncountable events |
| 16 | Invalid input and boundaries | principal, schedule, allocation, repayment refusals |

## Tests run
| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanMath.test.ts shared/utils/whatIfLoan.test.ts shared/utils/whatIf.qa.test.ts` | 3 files, **63 passed** (loan 33, What-If loan 5, What-If QA 25) |
| `npx vitest run shared/utils/groupFund shared/utils/groupFunds.qa.test.ts services/groupFunds` | 13 files, **137 passed** (existing Group Fund suites) |
| `npm run typecheck:shared` | passed, no errors |

**Not run:**
- the full `npm test`;
- the full `npx tsc -p tsconfig.json`;
- `npm run test:rules` (no rules changed).

Only new files under `shared/` were added, and `typecheck:shared` covers them.

## Unresolved design decisions
1. **Rate cap of 36 %:** chosen to keep the final-row residue a rounding difference. Please confirm, or name a higher cap and accept a larger final-installment difference.
2. **Bank interest allocation policy** (audit Q3) is deliberately not decided. The helpers accept any user-entered split. `splitFromInterest` supports entering the bank's interest figure, and `scheduleRowFor` gives the projected figures as a possible suggestion.
3. **Retroactive allocation changes** are refused: an effective month earlier than the current month is rejected. If a late-recognised exit should be allowed with a separate explicit approval, that needs a decision.
4. **The remainder rule** uses sorted member ids. The audit's other options were whole-rupee dues or giving the remainder to the organiser.
5. Still open from the audit:
   - Q1, the Jira epic;
   - Q2, whether the outstanding loan counts as the user's liability;
   - Q5, whether the user is a member;
   - Q6, the purpose limit;
   - Q7, closing while money is still outstanding;
   - Q8, recording disbursement;
   - Q10, how dues are re-split mid-loan. The current behaviour: each month's frozen installment is split equally across that month's allocation.

Phase 2 (write builders, the loan fields on `GroupFundEvent`) has not started.
