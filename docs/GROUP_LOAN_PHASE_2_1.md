# Group Loan, Phase 2.1: Accounting Design Corrections

**Follows:** `GROUP_LOAN_IMPLEMENTATION_AUDIT.md`, `GROUP_LOAN_PHASE_1.md`, `GROUP_LOAN_PHASE_2.md`.

**Branch:** `feature/group-loan-phase-1` (provisional name). Phases 1–2 are committed at `be4011ac`; this phase is uncommitted.

**Scope:** pure write plans and maths only. No store, rules, Supabase, UI or navigation.

**Status of each requested item:**

| Item | Status |
|---|---|
| 1. Disbursement | Implemented |
| 2. Organiser advance | Implemented. Its net-worth effect needs a follow-up change outside Group Funds (§3.4). |
| 3. Corrections after closure | Implemented: a correction that keeps the principal, plus an explicit reopen |
| 4. Purpose transfer restrictions | Implemented |

## 1. Key decisions

| Decision | Why |
|---|---|
| **Three purposes per loan,** fixed by `loanRole`: `proceeds` (`<loanId>-prc`, ad hoc), `repayment` (`<loanId>-loan`, monthly) and an optional `savings` (`<loanId>-sav`, monthly). Each carries `loanId`. | Bank money, member repayments and savings are kept apart, so none can quietly pay for another. A Phase 2 purpose with `loanId` and no role is read as `repayment`. |
| **New kinds are additive and kept *pending*:** `loan_disbursement`, `organiser_advance`, `advance_repayment` live in `GROUP_FUND_LOAN_EVENT_KINDS`, not `GROUP_FUND_EVENT_KINDS`. `GroupFundEventKind` covers both lists. | `GROUP_FUND_EVENT_KINDS` mirrors the **deployed** rules, and the existing contract test enforces that. Adding the kinds there before the rules change (Phase 3) would make that guard false. A **new** guard test asserts that the rules don't accept them yet, so Phase 3 must move them across. The existing guard is untouched. |
| **New totals buckets are optional:** `loanDisbursed`, `advances`, `advancesRepaid`. They are missing (read as 0) on every fund without a loan and are created by `increment()`. | Existing fund documents stay valid without a migration. `emptyGroupFundTotals`, fund creation and the rules' six required keys are unchanged. |
| **New entry source:** `group_fund_loan_disbursement`, added to `isGroupFundEntrySource`. | Account screens show it as "Held for others", never income. The balance machinery reads `direction` generically. |
| **No fabricated account movements.** Only the disbursement (a real credit) and the repayment (a real debit) write account entries. An advance and its pay-back only re-label money already in the account. | "Never fabricate an account credit." |

**Held formula, now:**
```
held = opening + contributions + transfersIn − payouts − transfersOut
       + loanDisbursed + advances − advancesRepaid
```
- It is defined once, in `groupFundEventEffect`.
- `rebuildGroupFundTotals` / `reconcileGroupFund` compare the optional buckets too, treating a missing one as 0.

## 2. Bank disbursement: `buildLoanDisbursement(ctx, fund, loan, input)`
**Input:** `{ amount, date, accountId, reference?, note? }`.

**Accounting flow** (₹1,20,000 sanctioned, ₹1,00,000 received in HDFC):

| Record | Effect |
|---|---|
| Event `loan_disbursement` | `purposeId = <loanId>-prc`, `loanId`, account, reference. No `memberId`. |
| Account entry `gf_<eventId>` | credit ₹1,00,000, source `group_fund_loan_disbursement` |
| Balance leg | HDFC +₹1,00,000 |
| Fund | `totals.loanDisbursed` +1,00,000, `held` +1,00,000; proceeds purpose `held` +1,00,000; `heldByAccount.hdfc` +1,00,000 |
| Loan | `totals.disbursed` +1,00,000, `lastEventId`, **literal** next `version` |
| Net worth | Unchanged: the balance and the held-for-others liability both rise |

**Rules it enforces:**
- **One per loan (R1):** refused while `totals.disbursed > 0` (`loan_already_disbursed`). Undoing it sets that back to 0, after which a corrected disbursement can be recorded.
  - Two offline devices can't both record one: the loan document is written with a literal version.
  - Phase 3 rules should also require `disbursed == 0` before.
- **May be less than the principal;** more is refused (`exceeds_principal`).
- **Cash or bank account only:** the account is required, and the store refuses cards (existing).
- **Never assumed:** creating a loan records no disbursement (tested).

**Proceeds hold only the bank's money.** Dues, openings and backfills into proceeds are refused (`loan_proceeds_bank_only`), and so is any transfer into proceeds. Proceeds are handed out with an **ordinary payout**: a debit with a recipient. That payout carries no `loanId`, so it never counts as a bank repayment.

**Undo:**
- The ordinary reversal: a debit `gf_rev_<…>` and `totals.disbursed` back down.
- Refused once the proceeds have been handed out (`exceeds_held`), so held can never go negative.

## 3. Repayment shortfall: organiser advance
### 3.1 Model (new financial concept)
An **organiser advance** is the organiser's own money, used toward an actual bank repayment that the members' dues didn't cover. The group owes it back.

- `organiser_advance`: `held` +a in the repayment purpose and in the paying account (`heldByAccount`). **No account entry:** the money is already in the organiser's account; it becomes the group's for this repayment.
- `advance_repayment`: `held` −a in the repayment purpose and the chosen account. **No account entry:** group money in the account becomes the organiser's again.
- Loan totals: `advanced` and `advanceRepaid`. **Owed to the organiser = advanced − advanceRepaid.**

### 3.2 Flow (members paid ₹7,000; the bank took ₹10,000)
`buildLoanRepayment(…, { amount: 10000, principalPart, interestPart, advance: 3000 })` produces **one plan**:

| # | Event | Held, repayment purpose | Account |
|---|---|---|---|
| (before) | dues | ₹7,000 | HDFC already includes the ₹7,000 |
| 1 | `organiser_advance` `r1__adv`, ₹3,000 | ₹10,000 | none (no entry) |
| 2 | `payout` `r1`, ₹10,000 with its split, `heldDraw {hdfc: 10000}` | **₹0** (never negative) | **one** debit, HDFC −₹10,000 |
| Loan | principal and interest increments, plus `totals.advanced` +3,000 | | |

- Without `advance`, the same repayment is refused (`exceeds_held`).
- With too small an advance, it is still `exceeds_held`.
- An advance above the amount, or of zero, is `advance_invalid`.

### 3.3 Paying it back: `buildAdvanceReimbursement(ctx, fund, loan, { amount, date, accountId, note? })`
- Takes money from the repayment purpose, usually from later dues.
- Refused for more than is owed (`exceeds_advance`), more than the purpose holds (`exceeds_held`), or more than the fund holds in that account (`exceeds_account_held`).
- Works after the loan is closed.

### 3.4 Reversal and reconciliation
- **Each event is undone separately**, by the ordinary reversal. Each undo moves its loan total back by exactly its amount.
- **Order matters:**
  - an advance can't be undone while its repayment still stands (`exceeds_held`), because the money was spent;
  - nor once any of it has been paid back (`advance_already_repaid`).
  - Undo the pay-back, then the repayment, then the advance. This is tested, and it reconciles to zero.
- **Rebuild:** `rebuildGroupLoanFundingTotals(events, loan)` (new, in `groupLoanMath.ts`) rebuilds `disbursed`, `advanced` and `advanceRepaid` from the history.
- **Reconcile:** `reconcileGroupLoan` now also compares those three (missing = 0) and flags `advanceRepaid > advanced`.

### 3.5 Net worth: not yet reflected (needs approval)
**The problem:** after an advance, the organiser's personal net worth *falls* by the advance. Their balance went down ₹10,000 but held money went down only ₹7,000, and the ₹3,000 the group owes them is not counted anywhere.

**The fix (not built here; it's outside Group Funds):**
- Add an asset line to `composeNetWorth`, "Owed to you by group funds" = Σ over loans of (`advanced − advanceRepaid`), from stored loan totals.
- Do the same in runway, if it should count as receivable.
- **Until then, the advance UI must not ship.**

## 4. Corrections after closure
**Review of the Phase 2 rule:** refusing a repayment undo on a closed loan prevents *silent* reopening. But it also blocked every correction.

**The safe mechanism:**
1. **`buildLoanRepaymentCorrection(ctx, fund, loan, { target, knownEvents, date, replacement })`**
   - One plan, containing:
     - the reversal `rev_<target>`, with the exact split back;
     - the corrected repayment, as a new payout with its own split.
     - The loan totals move by the difference.
   - **On a closed loan,** the replacement must keep the **same principal** (otherwise `loan_correction_invalid`). The loan therefore stays fully repaid and stays closed. Interest, amount, date, account and reference can all be corrected.
   - It never writes the fund's `activeLoanId`, so it is safe while **another loan is active** (tested: L2 is untouched).
   - The original event is immutable, and a second correction of the same event is refused (`already_reversed`).
2. **`buildReopenGroupLoan(ctx, fund, loan, { approved: true })`**
   - Needed to change a closed loan's principal.
   - Explicit approval is required.
   - **Refused if any other loan is active** (`loan_active_exists`), so it never overrides one.
   - Restores the repayment and proceeds purposes, sets `activeLoanId`, `status: active` and `reopenedAtMs`.
   - After this, ordinary undo and repayment work. Re-closing uses `buildCloseGroupLoan`.
3. **A plain undo** of a closed loan's repayment is **still refused** (`loan_closed`).
4. **Disbursement and advance undos** are allowed on a closed loan. They don't change the principal outstanding.

## 5. Purpose transfer restrictions (`buildPurposeTransfer`)
| From → to | Rule |
|---|---|
| Anything → **proceeds** | Always refused (`loan_transfer_not_allowed`) |
| Any move where either side is a loan purpose (proceeds, repayment, savings) | Requires `authorised: true` **and** a non-empty `note` (the reason), which both transfer events keep (`transfer_reason_required`) |
| Ordinary → ordinary | Unchanged. `authorised` is ignored, and the plan is identical (tested). |

**Other effects:**
- Moving money into the repayment purpose doesn't touch the loan: only a recorded repayment reduces principal.
- Savings → repayment is allowed only explicitly.

**Related guards:**
- `buildEditGroupFund` locks **all** of the active loan's purposes: they can't be archived, given `expectedPerMember`, or have their cadence changed. It preserves `loanId` and `loanRole` whatever the form sends.
- `buildCloseGroupLoan` archives the repayment and proceeds purposes. Savings stay open, because they belong to the members.

## 6. Files changed (this phase)
| File | Change |
|---|---|
| `shared/types/groupFund.ts` | `GROUP_FUND_LOAN_EVENT_KINDS` (pending), `GroupFundEventKind` covers both lists, `GROUP_FUND_LOAN_ROLES` and `GroupFundPurpose.loanRole`, optional totals buckets |
| `shared/types/expense.ts` | `AccountEntrySource` + `group_fund_loan_disbursement` |
| `shared/types/groupFundLoan.ts` | Optional `disbursed`, `advanced`, `advanceRepaid` totals; `proceedsPurposeId`; `reopenedAtMs` |
| `shared/utils/groupFundModel.ts` | New issues; disbursement source in `isGroupFundEntrySource`; `purposeLoanRole` |
| `shared/utils/groupFundMath.ts` | Effects of the three kinds; `OPTIONAL_GROUP_FUND_BUCKETS`; missing buckets treated as 0 in rebuild and reconcile |
| `shared/utils/groupLoanMath.ts` | `rebuildGroupLoanFundingTotals`; `reconcileGroupLoan` covers it |
| `shared/utils/groupFundMessages.ts` | Labels, history rows and issue wording for the new kinds and issues |
| `shared/utils/groupFundWrites.ts` | Proceeds purpose and roles at loan creation; role-aware guards (dues, payout, past payout, backfill, opening); transfer restrictions; payout split into `payoutParts`; advance option on `buildLoanRepayment`; `buildLoanDisbursement`, `buildAdvanceReimbursement`, `buildLoanRepaymentCorrection`, `buildReopenGroupLoan`; generalised loan undo (`repaymentUndo`, `fundingUndo`); close archives proceeds too |
| `shared/utils/groupLoanWrites.test.ts` | Three Phase 2 expectations updated for the new purpose layout (proceeds purpose, roles, close archives proceeds) |
| `shared/utils/groupLoanAccounting.test.ts` | **New**, 21 tests |
| `docs/GROUP_LOAN_PHASE_2_1.md` | **New**, this document |

## 7. Tests (`shared/utils/groupLoanAccounting.test.ts`, 21)
- **Pending-kinds guard:** the loan kinds and the disbursement source are absent from `GROUP_FUND_EVENT_KINDS` and from the deployed rules.
- **Disbursement:**
  - actual disbursement (event, credit entry, leg, held and account increments, loan increment, literal version, reconciled);
  - below principal;
  - duplicate, above principal, missing account, zero;
  - never assumed;
  - undo, then re-record, refused once the proceeds were handed out;
  - proceeds take no dues or openings;
  - handing proceeds out is a plain payout.
- **Advance:**
  - insufficient collections refused;
  - ₹7,000 + ₹3,000 advance → one ₹10,000 debit, no credit, held exactly 0, loan advanced 3,000, reconciled;
  - bad advance amounts;
  - pay-back from later dues (no balance change, the over-owed and over-held limits);
  - undo order and reconciliation.
- **After closure:**
  - plain undo still refused;
  - interest correction keeps the loan closed and reconciles;
  - works with L2 active, without touching it;
  - a principal change needs reopen;
  - reopen needs approval and refuses with L2 active;
  - reopen then undo;
  - a corrected or other-loan target refused.
- **Transfers:**
  - authorisation and reason required, kept in the events;
  - nothing into proceeds;
  - an ordinary transfer is identical.
- **Non-loan regression:** a fund without a loan never gains the optional buckets, and its rebuild is identical.

## 8. Results
| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanAccounting.test.ts` | **21 passed** |
| `npx vitest run shared/utils/groupLoan shared/utils/groupFund shared/utils/groupFunds.qa.test.ts services/groupFunds lib/groupFundReads.test.ts shared/utils/whatIfLoan.test.ts shared/utils/accountBalance.test.ts shared/utils/netWorth.test.ts` | 20 files, **328 passed** |
| `npm run typecheck:shared` | passed, no errors |
| `npx vitest run` (full suite) | 687 files, **9,554 passed**, 0 failed |
| `npx tsc -p tsconfig.json --noEmit` | **exit 0**, no errors |

**Existing Group Fund suites:** these pass **unmodified**, including the rules contract test (`groupFundModel.rules.contract.test.ts`): `groupFundWrites`, `groupFundMath`, `groupFundModel`, the rules contract test, `groupFundBackfill`, `groupFundDuplicates`, `groupFundMessages`, `groupFunds.qa`, `groupFundStore`, `groupFundReads`, `groupFundAccountActivity`, `groupFundNetWorth` and `groupFundMonthly`.

**Not run:** `npm run test:rules`. `firestore.rules` is unchanged, and every non-loan plan is unchanged.

## 9. Remaining limitations
1. **Nothing here is accepted by production rules yet.** Phase 3 must add:
   - the three kinds, and move them into `GROUP_FUND_EVENT_KINDS` (the new guard test forces this);
   - the disbursement entry source;
   - the optional buckets in `groupFundTotalsOk` and the held formula;
   - the kinds' held delta in `groupFundHeldDelta`;
   - `loanRole` on purposes;
   - the event fields;
   - the two-event plans (advance + repayment; reversal + replacement), which need companion-event linking like the transfer pair;
   - the `groupFundLoans` document checks, including disbursed ≤ principal and == 0 before a disbursement, and advanceRepaid ≤ advanced.
   - The document-access count for the two-event batches must be verified on the emulator.
   - `isGroupFundEventKind` (document reads) still accepts only the deployed kinds until then.
2. **Net worth doesn't count an outstanding advance as owed to the organiser** (§3.5). This needs a `composeNetWorth`/runway change and approval, and the advance must not ship before it.
3. **Disbursed below principal:** the frozen schedule and `outstanding` stay on the **sanctioned** principal. If the bank charges interest on the disbursed amount only, the projection overstates. Should a short disbursement re-base the loan? That needs a decision; it isn't done silently.
4. **A disbursement uses a literal loan version,** so a repayment saved at the same moment on another device is rejected and must be retried. Repayments themselves use increments.
5. **An advance exists only as part of a repayment.** There's no standalone advance, e.g. for fees, and a correction can't include one. Undoing a repayment doesn't undo its advance automatically.
6. **An advance is paid back only from the repayment purpose.**
7. **Handing out proceeds records a recipient name,** not a member link.
8. **Purpose budget:** each loan adds up to 3 purposes, and archived ones still count toward the 20 limit. That allows about 6 loans per fund (audit Q6).
9. **Reopen records `reopenedAtMs` but no reason text.**
10. **Still open from earlier phases:**
    - the interest allocation policy (Q3);
    - backfilled loan dues;
    - Jira (Q1);
    - liability (Q2);
    - whether the user is a member (Q5).
