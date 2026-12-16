# Group Loan, Phase 3A.2: Correct Group Loan Disbursement Accounting

**Follows:** `GROUP_LOAN_PHASE_3A.md`, `GROUP_LOAN_PHASE_3A_1.md` (Issue 3). Implements the disbursement fix from that investigation. Does **not** touch Issue 1 (rule-evaluation budget) or Issue 2 (Supabase) — both remain exactly as 3A.1 left them, for a later phase.

## Core requirement
Recording a Group Loan disbursement is a Group Fund / loan tracking fact only. It must never automatically credit the organiser's personal account, because the bank's money may never have reached any account Spendly tracks for this user.

## Root cause (confirmed, matches 3A.1's finding)
`buildLoanDisbursement` previously forced the organiser to pick one of their tracked `accountId`s, then wrote a real `accountEntries` row (`source: "group_fund_loan_disbursement"`, `direction: "credit"`) and a balance leg against it — raising that account's real `currentBalance` even when the money may have landed somewhere Spendly never tracks (a dedicated loan account, a joint account, cash). Net worth was already unaffected (the held-liability offset in `netWorth.ts` already worked), but the real account's `currentBalance` was fabricated, and the entry used the same mechanism (`accountEntries`) income uses, distinguished only by `source`.

## Implementation

### `buildLoanDisbursement` (`shared/utils/groupFundWrites.ts`)
- `LoanDisbursementInput` no longer accepts or requires `accountId`. It is now `{ amount, date, reference?, note? }`.
- The `loan_disbursement` event is now accountless: no `accountId`, no `accountEntryIds`.
- No `GroupFundAccountEntry` is created; `moneyPlan(ctx, fund, [event], [])` is called with an empty entries array, so `balanceLegs` is empty too — no real account balance moves, and the write produces nothing a journal rebuild or a report can read as income.
- Everything else is unchanged: the loan-active check, the proceeds-purpose lookup, the `loan_already_disbursed` guard, the sanctioned-principal bound, and `totals.disbursedPrincipal`'s increment.

### Internal Group Fund tracking mechanism (the "appropriate internal tracking" the brief asked for)
No new virtual-account concept was introduced. Instead, the fix **reuses a pattern the fund's own arithmetic already has**: `groupFundEventEffect`'s `loan_disbursement` case (`shared/utils/groupFundMath.ts`) only attributes `heldByAccount[accountId] += amount` `if (accountId)` — the same `if (accountId)` guard `opening` and `contribution` already use for a balance recorded with no account. With `accountId` simply absent from the event:
- `totals.held` and `totals.loanDisbursed` still rise by the disbursed amount (unconditional, not gated on `accountId`) — the fund's own ledger correctly shows it holds more money for the group.
- `heldByAccount` is **not** credited for this amount at all. It is not assigned to a virtual sentinel key either — a virtual key would still need to be filtered out of every consumer of `heldByAccount` (the "where the money is" reconciliation screen already flags an unrecognized account id as "deleted / shortfall"; see Known limitations below for why a sentinel was rejected).
- `totals.held > Σ heldByAccount` is not a new state: it is exactly the pre-existing "unattributed held money" the fund already supports for an opening balance recorded with no account (SPENDLY-688), and `GroupFundAccountsSection.tsx`'s existing `unattributed` calculation (`fund.totals.held − Σ heldByAccount`) already renders this gracefully with no code change.

**A reversal of a disbursement needs no special-case code either**, because `reversalOf` (in `groupFundWrites.ts`) iterates `target.accountEntryIds ?? []` to decide which account entries to reverse — with no `accountEntryIds` on the original event, it produces zero reversal entries, automatically. The reversal's effect on `totals.held`/`totals.loanDisbursed`/`totals.disbursedPrincipal` is unchanged (that arithmetic was never `accountId`-dependent).

### Removed, now-unreachable entry source
Since `buildLoanDisbursement` never writes an `accountEntries` row, `"group_fund_loan_disbursement"` became an unreachable `AccountEntrySource`. It is removed from:
- `shared/types/expense.ts`'s `AccountEntrySource` union;
- `shared/utils/groupFundModel.ts`'s `GROUP_FUND_ENTRY_SOURCES` list;
- `firestore.rules`' `groupFundEntrySources()`.

This keeps `shared/utils/groupFundModel.rules.contract.test.ts`'s "builders and rules agree on every entry source" check honest — leaving the source listed while no builder produces it would be exactly the kind of silent rules/builder drift that contract test exists to catch.

## Firestore rules

**Reviewed in full; no production rule line needed to change.** Verified by direct inspection before touching anything:
- `groupFundEventWellFormed` already treats `accountId` and `accountEntryIds` as fully optional on every event kind (`optionalText(d, 'accountId', 128)`, and `accountEntryIds` only checked `!d.keys().hasAny(['accountEntryIds']) || (...)`) — nothing requires either field for `loan_disbursement` specifically.
- `groupFundHeldDelta` computes the held change for `loan_disbursement` as `sign * ev.amount`, with no reference to `accountId` at all.
- `groupFundMoneyUpdate`'s `changed.hasOnly([...,'heldByAccount',...])` already permits `heldByAccount` to be an **unchanged** key (`diff().affectedKeys()` just won't include it when the write doesn't touch it) — it does not require every held-raising event to also touch `heldByAccount`.
- The one `heldByAccount`-specific check in `groupFundMoneyUpdate` only applies to `ev.kind == 'account_move'` (and its reversal), not `loan_disbursement`.
- `groupFundLoanMoneyUpdate`'s `loan_disbursement` branch checks only `r.totals.get('disbursedPrincipal', 0) == 0` — no `accountId` dependency.

The one rule change made was **removing** the now-dead `'group_fund_loan_disbursement'` entry from `groupFundEntrySources()` (a strict narrowing of the allowed set, not a weakening — an entry source nothing can produce should not be accepted).

**Verified, not just reasoned about**: the full emulator suite, including the rewritten `firestore/groupFundLoans.rules.test.ts` disbursement tests, confirms a disbursement event with no `accountId`/`accountEntryIds` is **accepted**, produces **no** `accountEntries` document, and leaves every tracked account's `currentBalance` exactly as it was.

## Tests and exact results

| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanPrincipals.test.ts shared/utils/groupFundModel.rules.contract.test.ts shared/utils/groupLoanWrites.test.ts shared/utils/groupFund shared/utils/groupLoan shared/utils/groupFunds.qa.test.ts services/groupFunds lib/groupFundReads.test.ts` | **19 files, 250 passed** |
| `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts"` (full rules suite, all 43 files, including `groupFundLoans.rules.test.ts` and the unmodified `groupFunds.rules.test.ts`) | **43 files passed, 773 passed, 1 skipped (774)** — identical pass count to Phase 3A, confirming no regression anywhere else in rules |
| `npx tsc -p tsconfig.json --noEmit` | **exit 0**, no errors |
| `npx vitest run` (full repository suite) | **684/689 files, 9,572/9,577 passed** on the first full run; the 5 failures were all `"Test timed out in 5000ms"` on generic whole-repo file-scan tests (`lib/categoryRevision.test.ts`, `scripts/readmodelMoneyGuard.test.ts`, `scripts/readmodelSyncCore.test.ts`, `scripts/retiredSummaries.test.ts`, `lib/readModelLocal/providerSwitch.test.ts`) unrelated to this change; re-run individually, all **5 files / 126 tests passed** in under 2s each, confirming CPU-contention flakiness under the full parallel run, not a regression |

Within `firestore/groupFundLoans.rules.test.ts`'s `"disbursement"` block specifically, every scenario the brief asked for is covered:
- **Loan disbursement without a personal account**: the primary disbursement test builds the event with no `accountId` and asserts it is accepted.
- **Personal account balance remains unchanged**: both `hdfc` and `cash` accounts' `currentBalance` are read after the disbursement and asserted equal to their pre-disbursement value (200,000, unchanged).
- **No personal account entry is created**: `p.accountEntries` is asserted `[]` before the write, and after committing, a direct read of the `accountEntries/gf_d1` path (in the "account entry source and account activity" regression test) confirms no such document exists.
- **Group Fund held balance is correct**: `fund.totals.held` and `fund.byPurpose["L1-prc"].held` rise by the disbursed amount; `fund.heldByAccount` is asserted `{}`.
- **Loan disbursement totals are correct**: `loan.totals.disbursedPrincipal` matches the disbursed amount, `reconcileGroupLoan` returns no issues.
- **Disbursement reversal works correctly**: the reversal test asserts `rev.accountEntries` is `[]` (nothing to undo on a real account), confirms `totals.disbursedPrincipal` returns to 0, confirms the account's `currentBalance` is still unchanged, and confirms a fresh disbursement can be recorded afterward.
- **Reconciliation succeeds**: `reconcileGroupFund`/`reconcileGroupLoan` return `[]` in every disbursement scenario in both the TS unit tests (`groupLoanAccounting.test.ts`) and the emulator tests.
- **Existing non-loan Group Fund behaviour remains unchanged**: the full, unmodified `firestore/groupFunds.rules.test.ts` suite (31 tests) and the full TS Group Fund suite pass with no changes to their own files; `GROUP_FUND_ENTRY_SOURCES`'s removal of one unreachable value doesn't touch any other source's behavior.

## Files changed
| File | Change |
|---|---|
| `shared/utils/groupFundWrites.ts` | `buildLoanDisbursement` rewritten: `accountId` removed from input; no `accountEntries` row; accountless event |
| `shared/types/expense.ts` | `"group_fund_loan_disbursement"` removed from `AccountEntrySource` (unreachable) |
| `shared/utils/groupFundModel.ts` | Same value removed from `GROUP_FUND_ENTRY_SOURCES` |
| `firestore.rules` | Same value removed from `groupFundEntrySources()` (strict narrowing; no other line changed) |
| `firestore/groupFundLoans.rules.test.ts` | Disbursement, reversal, concurrency, and account-entry-regression tests updated: no `accountId`, assert no entry/balance-leg/heldByAccount change |
| `shared/utils/groupLoanAccounting.test.ts` | `disburse()` helper and the `buildLoanDisbursement` describe block rewritten for the accountless design; the "kinds are deployed" test flipped to assert the old source is **not** in the deployed list |
| `shared/utils/groupLoanPrincipals.test.ts` | Two `buildLoanDisbursement` calls updated (drop `accountId`) |
| `shared/utils/groupFundModel.rules.contract.test.ts` | One `buildLoanDisbursement` fixture call updated (drop `accountId`) |
| `docs/GROUP_LOAN_PHASE_3A_2.md` | **New**, this document |

No change to `shared/utils/groupFundMath.ts`, `shared/utils/groupLoanMath.ts` (loan calculations untouched, per the boundary), any UI/component file, navigation, or Supabase files.

## Accounting formulas (unchanged math, now accountless)
```
On disbursement:
  totals.held          += amount
  totals.loanDisbursed  += amount
  byPurpose[proceeds].held         += amount
  byPurpose[proceeds].loanDisbursed += amount
  loan.totals.disbursedPrincipal   += amount
  heldByAccount                     — untouched (no accountId on the event)

On its reversal:
  (all of the above, negated)
  accountEntries                    — none to reverse (none were written)

Net worth (netWorth.ts, unchanged):
  groupFundLiabilities = max(0, groupFundHeld)   // totals.held is already in this
  No asset-side change at all (no accountEntries ⇒ no currentBalance change)
  ⇒ net worth is exactly unaffected by a disbursement, same as before this fix —
    the difference is that now this holds even when no personal account is named.
```

## Known limitations
1. **The organiser still has no way to record "I actually received this into account X"** as a separate, later confirmation (3A.1's option (a)/(b)). That remains an explicit open decision, deferred to a future phase along with UI work — this phase only removes the incorrect automatic credit; it does not add the optional confirmation step back.
2. **A virtual/sentinel `heldByAccount` key was deliberately rejected**, not merely deferred. Inspection of `shared/utils/groupFundMath.ts`'s `reconcileHeldByAccount` and `components/groupFunds/GroupFundAccountsSection.tsx` (the existing "where the money is" screen) showed that any key not matching a real tracked account is treated as a deleted account with a shortfall equal to the full held amount — a virtual sentinel would have triggered a false "deleted account" flag on every fund with an undisbursed-into-any-account loan. The accountless design (reusing the existing "unattributed held money" concept) avoids this entirely, with no change to either file.
3. **Issues 1 (rule-evaluation budget) and 2 (Supabase dual-write) from `GROUP_LOAN_PHASE_3A_1.md` are untouched** — this phase was scoped to Issue 3 only, per the brief's explicit boundary.
4. **No UI or navigation** for recording a disbursement exists yet (none existed before this phase either) — the write builder is ready, but nothing in the app calls it yet.
5. **Loan calculations are unchanged** — the schedule, amortization, and every approved Phase 2.2 accounting decision are untouched.

**Stopping after Phase 3A.2, as instructed.**
