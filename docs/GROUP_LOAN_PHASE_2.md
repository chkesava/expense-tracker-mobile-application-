# Group Loan, Phase 2: Financial Write Builders

**Follows:**
- `docs/GROUP_LOAN_IMPLEMENTATION_AUDIT.md` (Phase 0);
- `docs/GROUP_LOAN_PHASE_1.md` (Phase 1).

**Branch:** `feature/group-loan-phase-1` (provisional; there is no Jira key yet). The work is uncommitted.

**Scope:**
- Built here: pure write plans only.
- Not built here: the Firestore store or commit, rules, indexes, Supabase, UI or jobs.
- **Disbursement is designed but not built**, and is stopped for review (§5).

## 1. Implementation summary
Loans plug into the existing Group Fund accounting. There is no new ledger and no new event kind.

**How each action is recorded:**

| Action | Recorded as | Account effect |
|---|---|---|
| Member loan dues | an ordinary `contribution` on the loan's own purpose, carrying `loanId` | the existing credit entry |
| Actual bank repayment | an ordinary `payout` from that purpose, carrying `loanId`, `principalPart` and `interestPart` | the existing debit entry |
| Savings | ordinary contributions to a separate purpose | as any contribution |

The loan document moves in the same plan as the money:
- it is created with the loan;
- its totals move with each repayment and its reversal;
- its allocations change with an approved split change;
- its status changes on close.

**Builders added:**
- `buildCreateGroupLoan`;
- `buildLoanRepayment`;
- `buildLoanAllocationChange`;
- `buildCloseGroupLoan`.

**Builders extended,** only when a loan is involved:
- `buildContribution`;
- `buildReversal`;
- `buildEditGroupFund`;
- `buildPayout`, `buildPastPayout`, `buildBackfillContribution`.

Every non-loan plan is unchanged. The existing tests pass unmodified, and dedicated tests compare loan-aware calls against plain calls.

## 2. New and modified types
| Type | Change |
|---|---|
| `GroupFundEvent` | Optional `loanId`, `principalPart`, `interestPart` |
| `GroupFundPurpose` | Optional `loanId`: marks a loan's repayment purpose. It is fixed at creation; an edit can't add, change or drop it. |
| `GroupFund` | Optional `activeLoanId?: string \| null` (`null` after a close) |
| `GroupLoan` (`groupFundLoan.ts`) | Adds `name` and `schemaVersion`; `GROUP_LOAN_SCHEMA_VERSION = 1` |
| `GroupFundWritePlan` | `mode` gains `"none"` (the fund document isn't written); optional `loan?: GroupFundLoanWrite` |
| `GroupFundLoanWrite` (new) | `{ loanId, mode: create \| update, fields, increments, version }`, the loan document's part of the same batch |
| `GroupFundIssue` | Adds the loan issues listed below, plus all of Phase 1's `GroupLoanIssue`. Each has wording in `groupFundMessages.ts`. |
| `ContributionInput` | Optional `loanId`. `buildContribution` takes an optional 4th argument, `loan`. |
| `ReversalInput` | Optional `loan` |
| New inputs | `CreateGroupLoanInput`, `LoanRepaymentInput`, `LoanAllocationChangeInput` |

The new issues are:
- `loan_active_exists`, `loan_exists`, `loan_unknown`;
- `loan_required`, `loan_repayment_required`;
- `loan_purpose_mismatch`, `loan_purpose_locked`;
- `loan_period_outside_schedule`, `loan_outstanding`;
- `allocation_missing`, `member_not_in_allocation`, `member_not_owing`.

## 3. Write builders
| Builder | Validates | Writes |
|---|---|---|
| `buildCreateGroupLoan(ctx, fund, input)` | fund active; no `activeLoanId`; safe `loanId` (≤ 56 characters); loan id not used before in this fund; name; Phase 1 terms (`projectGroupLoan`); first allocation (`initialGroupLoanAllocation`); members exist, aren't archived, and are in the fund in the first month; savings amount; purpose limit and unique names | **Fund:** `purposes` + `<loanId>-loan` (with `loanId`) and an optional `<loanId>-sav`, plus `activeLoanId`, with a literal `version + 1`. **Loan:** `create` with the frozen schedule, `calcVersion`, the first approved allocation (`approvedBy = ctx.uid`, `approvedAtMs = ctx.nowMs`) and zero totals. **No events, entries or balance legs.** |
| `buildContribution(ctx, fund, input, loan?)` | All existing checks, then for a loan: the loan matches and is active; it's the loan's purpose; the month is in the schedule; the member is in **that month's** allocation. A loan purpose without `loanId` is refused (`loan_required`). | The existing contribution, plus `loanId` on the event. The loan document is not written, so dues never reduce principal. Partial and repeat payments are allowed. |
| `buildLoanRepayment(ctx, fund, loan, input)` | the fund's active loan; the split is valid, adds up to the amount exactly, and principal ≤ outstanding (Phase 1 `validateGroupLoanRepayment`); optional period; the existing payout checks (account, texts, `exceeds_held`) | The existing payout event, entry and debit leg, plus `loanId`, `principalPart`, `interestPart` and an optional `period`. **Loan:** `increment` of `principalRepaid +p`, `interestPaid +i`, `outstanding −p`, with `version: increment(1)` and `lastEventId = eventId`. |
| `buildLoanAllocationChange(ctx, fund, loan, input)` | active loan; fund not archived; `approved === true`; Phase 1 `appendGroupLoanAllocation` (after the latest allocation, not before the current month, within the schedule, an actual change, not closed); members valid in the effective month; savings only if the loan has a savings purpose | **Loan only** (`plan.mode = "none"`): `allocations` with the new entry appended, written with a literal `version + 1`. The schedule and principal are untouched. |
| `buildCloseGroupLoan(ctx, fund, loan)` | active loan; outstanding = 0 (otherwise `loan_outstanding`) | **Fund:** `activeLoanId: null` and the loan's purpose archived, with a literal `version + 1`. **Loan:** `status: closed`, `closedAtMs`, with a literal `version + 1`. Nothing is deleted. |
| `buildReversal(…, { loan })` | For a loan repayment: the loan matches and is active; the original split is well formed; undoing it can't take totals below 0 | The existing reversal (`rev_<id>`, `gf_rev_*` entries), now also copying `loanId`, `principalPart` and `interestPart`. **Loan:** the exact negated increments, with `lastEventId = rev_<id>`. Undoing loan dues copies `loanId` and doesn't touch the loan. |

**Guards added to existing builders.** These only affect purposes carrying a `loanId`, and none existed before this phase.

| Builder | New refusal |
|---|---|
| `buildPayout` / `buildPastPayout` on a loan purpose | `loan_repayment_required` (must go through the repayment builder) |
| `buildBackfillContribution` on a loan purpose | `loan_required` (backfilled loan dues aren't supported yet; see §11) |
| `buildEditGroupFund` | Keeps each stored purpose's `loanId` whatever the form sends; a new purpose can't claim one. The active loan's purpose can't be archived, given `expectedPerMember`, or changed from monthly (`loan_purpose_locked`). |

## 4. Event model changes
- **No new event kinds and no new account-entry sources.** Dues are contributions and repayments are payouts; their meaning is unchanged.
- `loanId` identifies loan dues (contribution) and bank repayments (payout).
- Only a repayment payout carries `principalPart` + `interestPart` (= `amount`).
- A reversal copies all three, as it already copies `heldDraw`. That makes `rebuildGroupLoanTotals` (Phase 1) work from the history alone.
- Events without these fields are exactly as before.

## 5. Disbursement: stopped for review
**Why it isn't built:** no existing kind represents "the bank lent the group money and it landed in my account".
- `contribution` would claim a member paid it. That's wrong, and the event also needs a `memberId`.
- `opening` writes no account entry: it means the money was already in the balance.
- No `totals` bucket fits. `held = opening + contributions + transfersIn − payouts − transfersOut` is enforced exactly by the rules (`groupFundTotalsOk`, with `hasAll` on these six keys).

Recording it with any existing kind would mislabel the money or break the held formula. Per the brief, this part is stopped.

**Proposed additive design (for approval before Phase 3):**

| Area | Change |
|---|---|
| Event kind | `loan_disbursement` (appended to `GROUP_FUND_EVENT_KINDS`). Carries `loanId`, `accountId`, `date`, `reference`, `note`; no `memberId`. |
| Effect | `buckets.loanDisbursed +a`, `held +a`, `heldByAccount[accountId] +a`. A reversal negates it as usual. |
| Totals | Optional `loanDisbursed` bucket, read as 0 when missing, so existing funds stay valid without a migration. `held = opening + contributions + loanDisbursed + transfersIn − payouts − transfersOut`. |
| Account entry | New source `group_fund_loan_disbursement`, a credit, id `gf_<eventId>`. It is added to `isGroupFundEntrySource`, the rules' `groupFundEntrySources`, and account-activity labelling ("Held for others", never income). |
| Loan document | `totals.disbursed` (increment). Duplicate protection: either a fixed event id `disb~<loanId>` (one disbursement per loan; create-only blocks a second), or tranches capped at `disbursed ≤ principal`. **Decision needed.** |
| Purpose | Credited to the loan's purpose, or to a separate "loan funds" purpose. Handing the money out to members would then need its own recorded payout from that purpose. **Decision needed**, because the loan purpose currently refuses plain payouts. |
| Net worth | Held rises with the balance, so the user's net worth is unchanged, which is correct. The outstanding loan stays off the user's net worth (audit Q2). |
| Rules (Phase 3) | `groupFundTotalsOk` and the held formula, `groupFundHeldDelta`, the event kind list, the entry sources, and the loan `disbursed ≤ principal` check |

**Guaranteed today:** a loan is never assumed to be disbursed. Creating one writes no event, no account entry, no balance leg and no held change (tested).

## 6. Atomic write-plan structure
One `GroupFundWritePlan` is turned into one ordered list of operations by `groupFundWritePlanToOps`, so the store can commit it as one `commitMutations` batch (Phase 3).

1. **The fund document**, unless `mode = "none"`:
   - `create`: a full set;
   - `update`: fields plus `increment()` totals plus `version` (increment for money, a literal next value for config).
2. **Events:** create-only `set`, stamped with `createdAt`/`updatedAt`.
3. **`accountEntries`:** create-only `set`.
4. **New: the loan document** at `users/{uid}/groupFundLoans/{loanId}`:
   - `create`: a full `set`, stamped with timestamps;
   - `update`: fields, `increment()` loan totals, `version` (increment for repayments and undos, a literal next value for allocation, close and create), and `updatedAt`.
5. **Account balance ops:** added by the store from `plan.balanceLegs` (`journalBalanceOps`), unchanged.

**Concurrency:**
- Repayments and undos use increments, so two devices' repayments both apply.
- Config-style loan writes (allocations, close) and the fund writes for create and close use literal versions, so a stale device is rejected. This is the same pattern Group Funds uses for config edits.

## 7. Idempotency and reversal behaviour
- **Repayment:** its id is `ctx.eventId`, minted once per submit, as for every money event. The entry is `gf_<eventId>`. The same inputs and id give an identical plan (tested). A replay is refused because events are create-only (rules: existing, plus Phase 3 for the loan document).
- **Loan create:** `loanId` is minted once per submit. The purpose ids are derived from it, so building again after it has landed returns `loan_exists`, never a second loan. The loan document create will be create-only in the rules (Phase 3).
- **Reversal:**
  - the fixed id `rev_<target>` means one undo per event (`already_reversed` from the builder; the rules already enforce it);
  - the loan totals move back by exactly the original split;
  - a mismatched split or an unknown or wrong loan is refused;
  - undoing a repayment on a **closed** loan is refused (`loan_closed`), so a closed loan never reopens;
  - undoing dues is always allowed, including on a closed loan, because it never touches the loan.
- **Reconciliation:** the end-to-end test checks `reconcileGroupLoan` and `reconcileGroupFund` (both empty) after dues, partial, interest-only and off-schedule repayments, an undo, and an allocation change.

## 8. Files changed
| File | Change |
|---|---|
| `shared/types/groupFund.ts` | Additive optional fields (§2) |
| `shared/types/groupFundLoan.ts` | `name`, `schemaVersion`, `GROUP_LOAN_SCHEMA_VERSION` |
| `shared/utils/groupFundModel.ts` | New issue codes (type only) |
| `shared/utils/groupFundMessages.ts` | Wording for the new codes (the `Record<GroupFundIssue, string>` is exhaustive) |
| `shared/utils/groupFundWrites.ts` | The loan builders. Contribution, payout, past-payout, backfill, edit and reversal are extended as in §3. The payout body is split into `payoutIssues` + `payoutPlan`, with the same output. Plan-to-ops handles `mode: "none"` and the loan document. |
| `shared/utils/groupLoanMath.test.ts` | Fixture gains `name` (the type now requires it) |
| `shared/utils/groupLoanWrites.test.ts` | **New**, 32 tests |
| `docs/GROUP_LOAN_PHASE_2.md` | **New**, this document |

## 9. Tests added (`shared/utils/groupLoanWrites.test.ts`, 32)
- **Creation:**
  - the full plan (purposes, `activeLoanId`, frozen schedule, approved allocation, zero totals);
  - no assumed disbursement (no events, entries, legs or held change; ops = fund update + loan set);
  - Per Member mode;
  - no savings purpose without savings;
  - invalid terms, members (unknown, archived, not yet joined, duplicate), name, savings and id;
  - archived fund;
  - purpose limit;
  - second active loan;
  - retry after it landed (`loan_exists`);
  - creation after a close.
- **Member collections:**
  - full (credit, held, loan untouched);
  - partial and multiple;
  - member outside the allocation;
  - unknown member;
  - months outside the schedule;
  - missing or wrong loan link;
  - savings separation, both ways;
  - non-loan contributions identical;
  - backfill refused.
- **Repayments:**
  - full (event, entry, leg, held, loan increments, ops);
  - partial, interest-only, off-schedule (explicit period) and several in a month, all reconciled;
  - interest-only increments;
  - split mismatch or invalid;
  - principal above outstanding;
  - over held;
  - missing account;
  - deterministic per event id;
  - plain and past payout refused on the loan purpose;
  - unknown, other-fund and closed loan.
- **Disbursement:** no assumed disbursement (above). The disbursement itself isn't built (§5).
- **Allocation changes:**
  - approved future change (loan-only op, history kept, version);
  - earlier months' dues, schedule and principal unchanged, with dues following the new split from May;
  - refusals: missing approval, retroactive, unknown, archived or not-yet-joined members, unchanged, closed loan, savings without a savings purpose;
  - leaving savings out counts as a change.
- **Closure:**
  - success (`activeLoanId: null`, purpose archived, versions);
  - refused with principal outstanding;
  - after closing: history kept, dues and repayments refused, the closed loan's repayment can't be undone, and a new loan can start (old purpose archived);
  - edit locks on the active loan's purpose, and `loanId` preserved.
- **Reversals:**
  - exact undo (split copied, entry credit, loan increments negated, totals match the rebuild, both reconciles empty);
  - double undo refused;
  - no loan, wrong loan, tampered split, impossible totals;
  - undoing dues;
  - non-loan undo identical.
- **End to end:** stored loan and fund totals equal the history, and the schedule never moves.

## 10. Commands and results
| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFund shared/utils/groupFunds.qa.test.ts services/groupFunds lib/groupFundReads.test.ts shared/utils/whatIfLoan.test.ts` | 17 files, **211 passed** |
| `npm run typecheck:shared` | passed, no errors |
| `npx vitest run` (full suite) | see §10a |
| `npx tsc -p tsconfig.json --noEmit` (full) | see §10a |

The existing Group Fund suites were run **unmodified**:
- `groupFundWrites`, `groupFundMath`, `groupFundModel`, the rules contract test, `groupFundBackfill`, `groupFundDuplicates`, `groupFundMessages`;
- `groupFunds.qa`, `groupFundStore`, `groupFundReads`;
- account activity, docs, monthly and net worth.

All pass.

**Not run:** `npm run test:rules` (the emulator rules suite). `firestore.rules` is unchanged, and every non-loan plan the emulator tests build is byte-for-byte the same.

### 10a. Full-suite results
- **`npx vitest run` (full suite):** 686 files, **9,532 passed and 1 failed**.
  - The failure was `scripts/readmodelSyncCore.test.ts` › "a millisecond field compares as a number…", a **5 s timeout** on a dynamic `import()`. The suite was running alongside the full `tsc`.
  - The file is unrelated to this phase. Rerun on its own (`npx vitest run scripts/readmodelSyncCore.test.ts`), it gave **45/45 passed**.
- **`npx tsc -p tsconfig.json --noEmit`:**
  - The first run found 3 errors, all in the new test, which read `.data` off a `MutationOp` union that includes `delete`. They were fixed with a narrowing helper (`dataOf`).
  - The rerun **exited 0 with no errors**.

## 11. Unresolved issues
1. **Disbursement (§5):** needs approval of the additive kind, bucket and source, plus two decisions: one disbursement or tranches, and which purpose it credits.
2. **Repaying before members have paid.** A repayment is a payout, so like every payout it can't exceed what the loan's purpose holds (`exceeds_held`; the rules enforce held ≥ 0). If the bank debits the installment before the dues come in, the user has to move money into the purpose first (a purpose transfer or opening). Decide whether that's acceptable or whether "fronted by me" needs its own design.
3. **Interest allocation policy** (audit Q3): still open. The builder takes whatever split the caller supplies.
4. **Backfilled loan dues** (`buildBackfillContribution`) are refused for loan purposes. Supporting them needs the allocation check and a fixed id that includes the loan.
5. **Leftover money in a closed loan's purpose** (overpaid dues) stays held. It can only leave by a purpose transfer, because plain payouts are refused on loan purposes.
6. **Purpose transfers and openings on the loan purpose are allowed.** This is useful for fronting money, but it means dues can also be moved out. Confirm, or lock transfers out of an active loan's purpose.
7. **An allocation change that leaves out `savingsPerMember`** stops savings from that month. The UI must pre-fill the current amount.
8. **The existing month tracker doesn't show the loan purpose yet.** It has no `expectedPerMember`, by design, so past months can't be rewritten. The allocation-based resolver for the month view is planned for the UI phases.
9. **Phase 3 rules must admit:**
   - `activeLoanId` (string or null) in the fund shape and the config-edit key list;
   - the event fields `loanId`, `principalPart` and `interestPart`, and their sum check;
   - reversal matching on those fields;
   - the new `groupFundLoans` collection (create-only create; schedule and principal immutable; allocations append-only; totals only alongside a linked repayment event; outstanding ≥ 0).
   - Also the document-access count for the repayment batch (audit §9). Until then these writes would be **refused by production rules**, so nothing may call them from the app.
10. Still open from the audit: Q1 (Jira), Q2 (liability), Q5 (is the user a member?), Q6 (the purpose limit: each loan adds 1–2 purposes toward the 20).

## 12. Deviations from the approved architecture
- **The loan is passed as an extra optional argument** to `buildContribution` (4th) and `buildReversal` (`input.loan`), rather than loaded inside the builder. This keeps the builders pure; the hook will load it from Firestore (R4.3a) in Phase 3.
- **`GroupFundWritePlan.mode` gains `"none"`,** for allocation changes that write only the loan.
- **Loan purposes are marked** with `GroupFundPurpose.loanId`. The audit didn't list this field. It lets the existing builders refuse non-loan money on a loan purpose without loading the loan.
- **The active loan's purpose is archived on close.** The audit said "archived", but the lock and the `loanId` preservation in edits are new.
- **`buildCreateGroupLoan` refuses at once** (one issue) for an archived fund, an existing active loan or a bad id, before validating the terms.
- **Disbursement is not implemented,** per the brief's instruction to stop when the existing model can't represent it accurately.
