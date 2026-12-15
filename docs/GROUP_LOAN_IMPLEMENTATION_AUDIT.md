# Group Loan & Amortization: Implementation Audit (Phase 0)

**Date:** 2026-12-15
**Branch inspected:** `main` at `746f30f7`
**Scope:** inspection and recommendations only. No source, rules, migrations or data were changed.
**Jira:** no ticket has been assigned yet (see §14, Q1).

Labels used in this document:
- **[Verified]**: read in the repository at the commit above, with the file and line cited.
- **[Recommendation]**: a proposal for later phases. Nothing here is built.
- Risks carry a **P0–P3** rank (`docs/AGENT_WORKFLOW.md` §7).

---

## 1. Executive Summary

Group Funds (epic SPENDLY-678, on `main`) already provides most of what a group loan needs:
- an append-only event ledger with idempotency;
- account legs that move real balances exactly once;
- reversals;
- a derived monthly tracker with no cron;
- strict Firestore rules;
- full Supabase dual-write.

A group loan is mostly **a new kind of purpose**. From the user's point of view:
- **Member dues** are ordinary `contribution` events.
- **Bank repayments** are ordinary `payout` events.
- **Savings/thrift** is a second, ordinary purpose.

That means the money flow, account balances, net-worth "held for others" line, reversals and offline behaviour can be reused as they are.

**What is genuinely new:**
1. **Loan terms and a frozen projected schedule.** These are pure reducing-balance maths. An amortizer already exists in `shared/utils/whatIfLoan.ts`, but its rules differ (see §6).
2. **Loan-level running totals** (principal repaid, interest paid, outstanding) and the principal/interest split on each actual bank repayment.
3. **Effective-dated member allocations.** Today a purpose's `expectedPerMember` is a single number applied to every month, past months included. That would break the rule that the original schedule must not change silently.
4. **One active loan per fund**, enforced in the builders and the rules.

**Recommended integration:**
- Add a new collection `users/{uid}/groupFundLoans/{loanId}` for the loan terms, the frozen schedule, the allocation versions and the loan totals.
- Make additive, optional fields on `groupFundEvents` (`loanId`, `principalPart`, `interestPart`) and on `groupFunds` (`activeLoanId`).
- Add new builders in `groupFundWrites.ts`.
- Teach the month summary to take a loan purpose's expected amount from the loan's allocation for that month.
- No new ledger, no cron, no new account-entry sources.

**Blockers before implementation:**
- a Jira epic and stories;
- decisions Q2–Q8 in §14, mainly:
  - whether the loan is the user's own liability in net worth;
  - how interest on an actual repayment is determined;
  - how rounding remainders are allocated;
  - whether the user is a member.

---

## 2. Existing Group Fund Architecture [Verified]

| Layer | File | Role |
|---|---|---|
| Types | `shared/types/groupFund.ts` | `GroupFund`, `GroupFundEvent`, purposes, members, totals, `GROUP_FUND_LIMITS` (20 purposes, 200 members), append-only enum ids |
| Validation | `shared/utils/groupFundModel.ts` | issues enum, `isSafeKey` (map-key ids `[A-Za-z0-9_-]{1,64}`), `fundStartPeriod`, `memberOwesIn` |
| Maths | `shared/utils/groupFundMath.ts` | `groupFundEventEffect` (one effect definition per kind), `rebuildGroupFundTotals`, `reconcileGroupFund`, `allocatePayoutDraw` (SPENDLY-752), `memberContributionStatus`, `groupFundMonthSummary`, `reconcileHeldByAccount` |
| Write plans | `shared/utils/groupFundWrites.ts` | pure builders (create, edit, contribution, payout, opening, transfer, account move, backfill, past payout, reversal) and `groupFundWritePlanToOps` |
| Store | `services/groupFunds/groupFundStore.ts` | id minting, `loadGroupFund` (Firestore only, R4.3a), `loadReversalContext`, `loadMemberMonthEvents`, `commitGroupFundWrite` (one `commitMutations` batch, refuses cards and missing accounts) |
| Hooks | `hooks/useGroupFunds.ts`, `useGroupFundHistory.ts`, `useGroupFundMonth.ts`, `useGroupFundActions.ts` | list (read switch `groupFunds`), history (25 live + cursor pages; screen switch `groupFundHistory`), month query, writes |
| Read model | `lib/readModel/groupFundSources.ts`, `groupFundsReadPath.ts`; `shared/utils/groupFundDocs.ts` | Supabase history and month pages, falling back to Firestore |
| UI | `app/(app)/group-funds/[id].tsx`; `components/groupFunds/*` | detail screen, form sheet, one event sheet with 6 modes, month section, accounts section, backfill sheet, hub list |
| Messages | `shared/utils/groupFundMessages.ts` | issue text, history wording, `canReverseGroupFundEvent` |
| Rules | `firestore.rules` lines ~780–1010 and 1379–1390 | strict shape, held invariant, linked-event checks, create-only events, reversal id `rev_<target>` |
| Indexes | `firestore.indexes.json` | `groupFundEvents (fundId, createdAtMs desc)` plus six cross-user overrides |
| Supabase | `supabase-readmodel/supabase/migrations/20261106000000_readmodel_group_funds.sql`; `shared/utils/readModel/mapping.ts` lines 924–949 | `group_funds` and `group_fund_events` tables, RLS, allowlist, purge |
| Server | `scripts/lib/snapshotDailyCore.ts` line 127; `scripts/repair-group-fund-held.ts` | the net-worth snapshot reads `summarizeGroupFundsHeld`, plus a one-off held repair |

**Fund document:**
- `name`, `notes`, `status`, `startPeriod`;
- `purposes[]` (`cadence` `monthly|adhoc`, `expectedPerMember?`, `target?`, `archived?`);
- `members[]` (`joinedPeriod?`, `leftPeriod?`, `archived?`);
- stored `totals`, `byPurpose`, `heldByAccount`;
- `version`, `lastEventId`, `createdAtMs`, timestamps.

**Members and membership periods:**
- Members are embedded in the fund and archived, never removed.
- A member owes from `joinedPeriod` (or the fund start) up to, but not including, `leftPeriod` (`memberOwesIn`, `groupFundModel.ts:185`).

---

## 3. Existing Financial Write and Event Flow [Verified]

1. **Submit and mint.** A sheet submits. The sheet mints the event id once per submit (`newGroupFundEventId`) and reuses it on retry.
2. **Load and build.** `useGroupFundActions.run` loads the fund from Firestore (`loadGroupFund`) and calls a pure builder.
3. **Validate.** The builder validates the action against the fund as this device sees it. It refuses over-payouts, archived funds, purposes or members, and over-reversals.
4. **Plan.** `moneyPlan` (`groupFundWrites.ts:188`) produces:
   - `increment()` for every total (`totals.*`, `byPurpose.<p>.*`, `heldByAccount.<a>`);
   - `version: increment(1)`;
   - `lastEventId` set to the event that takes money out, if there is one;
   - the events and the `accountEntries` rows (`gf_<eventId>`);
   - `balanceLegs`.
5. **Commit.** `commitGroupFundWrite` adds `journalBalanceOps` for the legs and sends **one** `commitMutations` batch through the outbox, with an ack check.

**Account balance integration:**
- A contribution writes a credit entry (`group_fund_contribution`); a payout writes a debit (`group_fund_payout`).
- Both are excluded from income, expense, budgets and the journal.
- Account screens show them as "Held for others" (`docs/SPENDLY-687-group-funds-ui.md`).

**Idempotency:**
- Events are create-only in the rules, and `/groupFundEvents/` is in `CREATE_ONLY_SEGMENTS` (`lib/commitMutations.ts:92`).
- A replayed batch fails as a whole and is dropped through its ack.
- Backfill ids are fixed (`bf~fund~period~purpose~member`).

**Reversals:**
- `buildReversal` (`groupFundWrites.ts:865`) writes `rev_<target>` with the exact negated effect, including `heldDraw`, plus `gf_rev_*` entries.
- The rules require the reversal to match its target's fund, kind, amount, purpose and `heldDraw` (`groupFundReversalMatches`).
- Each event can be reversed once, ever.

**Concurrency:**
- Money writes use `increment()`, so concurrent contributions from two devices both apply.
- Config edits write a literal `version: base+1`, so a stale edit is rejected.
- The rules keep `totals.held` and the linked purpose's `held` at or above zero, even for a stale offline device.

**Offline and retry:**
- These are inherited from `commitMutations` (outbox, ack, late-failure toast through `onLateFailure`).

**Read-model sync:**
- `commitMutations` notifies the per-write server push and `rm_client_apply`.
- Fund totals stay in Supabase `doc` only. SQL never sums them (`mapping.ts` comment, line 924).

---

## 4. Existing Monthly Tracker Architecture [Verified]

- **No month documents and no cron.** `useGroupFundMonth` runs one equality query, `groupFundEvents where fundId == f and period == M`, with `limit(500)` and no composite index.
  - Under `groupFundHistory = "supabase"` it reads `group_fund_events` by `fund_id` and `period`.
- **`groupFundMonthSummary(fund, monthEvents, period)`** (`groupFundMath.ts:371`):
  - For each **monthly** purpose with `expectedPerMember`, it lists each owing member as paid, partial or unpaid.
  - `collected` caps each member at their expected amount.
  - Reversed contributions subtract.
- **Partial and multiple payments** already work: received amounts are summed per member, purpose and period.
- **Duplicate-payment warning:** `loadMemberMonthEvents` plus `contributionDuplicateWarning` ("Already paid?").
- **Limitation that matters for loans:**
  - `memberContributionStatus` reads the purpose's **current** `expectedPerMember` for **every** period (`groupFundMath.ts:278–305`).
  - Editing that number therefore rewrites what past months show as expected.
  - Who owes also follows the current `joinedPeriod`/`leftPeriod` of fund members.
  - Both conflict with the rule that the original schedule must not change silently.

---

## 5. Proposed Group Loan Data Model [Recommendation]

### 5.1 New collection `users/{uid}/groupFundLoans/{loanId}`
A separate collection, not a field on the fund:
- it keeps closed loans as history;
- it keeps the fund document small (rule shape limits, 1 MiB);
- it leaves the existing fund rules untouched apart from one pointer field.

```
fundId, purposeId            // the loan-repayment purpose created with the loan
savingsPurposeId?            // optional thrift purpose (separate money; never reduces principal)
status: "active" | "closed"
mode: "per_member" | "total" // how the user entered the principal
principal                    // total group principal (per_member × participants when mode = per_member)
annualRatePct, tenureMonths, firstPeriod (YYYY-MM)
method: "reducing_monthly"   // only value in R1; persisted enum, append-only
calcVersion: 1               // pins the rounding rules that produced `schedule`
installment                  // projected EMI for the whole group
schedule: [{ period, opening, interest, principal, payment, closing }]   // frozen at creation
allocations: [{              // effective-dated, append-only
  effectivePeriod, memberIds[], perMemberDue, perMemberSavings?,
  approvedAtMs, approvedBy, note?
}]
totals: { principalRepaid, interestPaid, outstanding }   // stored, increment()
lastEventId, version, createdAtMs, closedAtMs?, createdAt, updatedAt
```

Size check: 120 rows × 6 numbers, plus a few allocations, is about 10–15 KB, well under 1 MiB. Cap the tenure in the builders and the rules (Q6).

### 5.2 Additive optional fields on `groupFundEvents`
- `loanId`: on loan contributions, loan repayments (payouts) and their reversals.
- `principalPart` and `interestPart`: on a loan repayment payout only. They must add up to `amount`, a check enforced in the builder and the rules.
- Reversals copy all three, as they already copy `heldDraw`.

### 5.3 Additive optional field on `groupFunds`
`activeLoanId`:
- set in the same batch as the loan is created (a config-style edit with a literal version);
- cleared when the loan is closed.

This is how "one active loan per fund" is enforced against two offline devices: the stale edit fails the version check.

### 5.4 Event mapping (no new event kinds)
| User action | Event | Account leg | Loan totals |
|---|---|---|---|
| Member pays loan dues | `contribution` on the loan purpose, `loanId`, `period` | credit (existing) | none |
| Member pays savings | `contribution` on the savings purpose | credit (existing) | none |
| Actual bank repayment | `payout` on the loan purpose, `loanId`, `principalPart`, `interestPart` | debit (existing) | `principalRepaid` +p, `interestPaid` +i, `outstanding` −p |
| Undo a repayment | `reversal` (copies the loan fields) | reversing entry (existing) | the exact negation |

Savings sit in their own purpose, so the existing guard means a repayment can never draw them. `buildPayout` checks the **loan** purpose's held amount (`groupFundWrites.ts:485`). Moving savings into the loan purpose would need an explicit purpose transfer, which the user must perform deliberately.

---

## 6. Proposed Loan Calculation Architecture [Recommendation]

New pure module `shared/utils/groupLoanMath.ts`, with vitest tests next to it and no React Native imports:

- **`projectGroupLoanSchedule(terms)`** builds the reducing-balance schedule:
  - `r = annual/12/100`;
  - `EMI = P·r/(1−(1+r)^−n)`, or `P/n` when `r = 0`;
  - each row's interest is `roundMoney(opening·r)`;
  - the last row absorbs the residue so `closing = 0`.
  - The approach mirrors `simulateWhatIfLoan` (`shared/utils/whatIfLoan.ts:103`).
  - **Do not call that function directly:**
    - it starts payments the month **after** `startDate`, whereas here the user supplies the first installment month;
    - it is coupled to What-If adjustments and provenance;
    - its rounding is not version-pinned.
  - **Options:** extract the shared kernel into one helper used by both, or copy the formula with its own tests. Extracting is preferred, and What-If's tests must stay green.
- **`allocateEqually(total, memberIds)`** splits the installment into per-member dues:
  - rounded to the paisa;
  - the remainder goes to a deterministic set (sorted ids) or to an organiser (Q4);
  - sum(member dues) is always the installment.
- **`allocationFor(loan, period)`** returns the latest allocation with `effectivePeriod ≤ period`. The month summary uses it in place of `purpose.expectedPerMember` and in place of the current fund membership.
- **`suggestRepaymentSplit(loan, amount, date)`** proposes principal and interest for an actual repayment. The user can override it (Q3). It reuses `allocateInterestFirst` (`shared/utils/interestMath.ts:193`): interest is paid first, then principal, and any overpayment is flagged.
- **`rebuildGroupLoanTotals(events)` and `reconcileGroupLoan(loan, events)`** mirror `rebuildGroupFundTotals`/`reconcileGroupFund`, so the stored loan totals are provably equal to the history. Screens show stored totals only.
- **Projected and actual stay separate:**
  - `schedule` is never mutated;
  - actuals come only from events;
  - a view helper places them side by side for each period (projected payment against actual repayments dated or attributed to that period).

---

## 7. Existing Files That Can Be Reused [Verified as present]

| File | Reuse |
|---|---|
| `shared/utils/groupFundWrites.ts` `buildContribution`, `buildPayout`, `buildReversal`, `moneyPlan`, `groupFundWritePlanToOps` | The money path for dues and repayments, extended with the loan fields |
| `shared/utils/groupFundMath.ts` `groupFundEventEffect`, `allocatePayoutDraw`, `memberMonthStatus`, `groupFundMonthSummary` | Held, account and draw maths unchanged; the month summary gains an expected-amount override |
| `services/groupFunds/groupFundStore.ts` | `commitGroupFundWrite` and `loadGroupFund`; add `loadGroupFundLoan` the same way |
| `lib/commitMutations.ts` | Outbox, ack and `CREATE_ONLY_SEGMENTS` (events already listed) |
| `services/ledger/journalBalanceOps.ts`, `fetchAccountTypes.ts` | Balance legs, and refusing cards |
| `shared/utils/interestMath.ts` `allocateInterestFirst`, `monthlyRateOf` | Repayment split |
| `shared/utils/whatIfLoan.ts` | The amortization formula, to extract or mirror |
| `shared/utils/money.ts` `roundMoney`; `shared/utils/dates.ts` month helpers | Rounding and periods |
| `hooks/useGroupFundMonth.ts` | The month query is unchanged (loan dues are contributions with `period`) |
| `hooks/useGroupFundHistory.ts` | History already shows every event; loan rows just need labels |
| `components/groupFunds/GroupFundEventSheet.tsx` | Contribution mode for dues; payout mode extended for repayments |
| `components/groupFunds/GroupFundMonthSection.tsx` | Paid, partial and unpaid rows for the loan purpose |
| `lib/errors.ts`, `writeSavedMessage`, `shared/utils/groupFundMessages.ts` | Feedback |

---

## 8. Files That Would Need Changes [Recommendation]

### Types, logic and persistence
| Path | Why |
|---|---|
| `shared/types/groupFund.ts` | Add optional `loanId`, `principalPart`, `interestPart` to `GroupFundEvent`, and `activeLoanId` to `GroupFund`. Add the new `GroupFundLoan` types, or place them in a new `shared/types/groupFundLoan.ts`. |
| `shared/utils/groupFundModel.ts` | New issues (`loan_active_exists`, `loan_closed`, `loan_split_invalid`, `allocation_invalid`, `exceeds_outstanding`) and validation of the loan terms |
| **new** `shared/utils/groupLoanMath.ts` (+ test) | Schedule, allocation, split, rebuild and reconcile (§6) |
| `shared/utils/groupFundWrites.ts` | New builders: `buildCreateGroupLoan`, `buildLoanRepayment`, `buildLoanAllocationChange`, `buildCloseGroupLoan`. Pass `loanId` through `buildContribution`. Make `reversalOf` copy the loan fields. Extend the plan to carry a loan document update next to the fund update. |
| `shared/utils/groupFundMath.ts` | `memberContributionStatus` / `groupFundMonthSummary`: accept an optional expected-amount and participant resolver per purpose and period. Behaviour for non-loan purposes must stay identical. |
| `services/groupFunds/groupFundStore.ts` | `loadGroupFundLoan`, `newGroupFundLoanId`, and commit of the loan document ops in the same batch |
| `hooks/useGroupFundActions.ts` | `createLoan`, `recordRepayment`, `changeAllocation`, `closeLoan` |
| **new** `hooks/useGroupFundLoans.ts` | Reads the fund's loans through `useReadModelSource("groupFundLoans")`, mounted only when the loan section renders (SPENDLY-406) |
| `shared/utils/groupFundMessages.ts` | Labels for loan dues and repayments, and the new issue text |

### Rules, indexes and contract
| Path | Why |
|---|---|
| `firestore.rules` | Add `activeLoanId` to `groupFundShape`. Add the loan fields and their sum check to `groupFundEventWellFormed`. Make `groupFundReversalMatches` match the loan fields. Add a new `groupFundLoans/{id}` match: strict shape, create linked to the fund's `activeLoanId`, `schedule` and `principal` immutable, `allocations` append-only, totals moved only alongside a linked repayment event, outstanding never below zero, no delete after money. |
| `firestore.indexes.json` | Cross-user overrides for `groupFundLoans` (`createdAt`, `updatedAt`, `createdAtMs`). No composite index if reads stay on equality filters (`fundId`, or `loanId` on events). |
| `shared/utils/groupFundModel.rules.contract.test.ts` | Field allowlists and enums for loans |
| `firestore/groupFunds.rules.test.ts` (or a new `groupFundLoans.rules.test.ts`) | Emulator coverage (§12) |

### Read model (mandatory dual-write, CLAUDE.md)
| Path | Why |
|---|---|
| `shared/utils/readModel/mapping.ts` | `TableSpec` for `group_fund_loans`; `EXTRA_CHANGE_FIELDS` `createdAtMs`; optionally a typed `loan_id` column on `group_fund_events` |
| **new** `supabase-readmodel/supabase/migrations/<date>_readmodel_group_fund_loans.sql` | Table, owner-only RLS, `rm_client_apply` allowlist restatement, purge, live counts, data quality, realtime trigger |
| `shared/utils/readModel/collectionMode.ts` | Register `groupFundLoans` |
| `lib/readModel/groupFundSources.ts`, `groupFundsReadPath.ts`, `lib/readModel/backend.ts` | Optional `loanId` filter for repayment history pages |
| Guards: `lib/readModelWriteHooks.test.ts`, `lib/readModelLocal/providerSwitch.test.ts`, `listenersOff.test.ts`, `shared/utils/readModel/mapping.test.ts`, `scripts/readmodelCrossUserIndexes.test.ts`, `pushRefs.test.ts`, `readmodelSyncCore.test.ts`, `readmodelVerify.test.ts`, the SQL tests | Cover the new collection. Never weaken them. |
| `docs/READ_MODEL_RULES.md` | Synced table count |

### UI
| Path | Why |
|---|---|
| `app/(app)/group-funds/[id].tsx` | A loan section (active loan summary, "Set up a loan" when there is none), and "More" menu entries |
| **new** `components/groupFunds/GroupFundLoanSection.tsx` | Outstanding, next projected installment, schedule against actuals |
| **new** `components/groupFunds/GroupFundLoanFormSheet.tsx` | Loan setup with mode toggle and live schedule preview |
| `components/groupFunds/GroupFundEventSheet.tsx` | New mode `loanRepayment` with principal/interest fields; contribution mode pre-fills dues from the allocation |
| `components/groupFunds/GroupFundMonthSection.tsx` | Loan purpose rows use the allocation's dues and participants |
| `components/groupFunds/GroupFundFormSheet.tsx` | Archiving a member who is in the active allocation warns that it doesn't change their loan dues (§11) |
| `shared/config/navigation.ts` + `app/(app)/_layout.tsx` + `RESTORABLE_ROUTES` | Only if a separate schedule route is added. Prefer a sheet or section to avoid this. |

**Not expected to change:** `shared/utils/netWorth.ts`, runway and `scripts/lib/snapshotDailyCore.ts`. Loan money already flows through `totals.held`. This depends on Q2.

---

## 9. Firestore and Supabase Impact [Recommendation]

**Firestore**
- One new collection and additive optional fields. Existing documents are untouched and there is no backfill.
- Rules: a repayment batch now also updates the loan document. Each extra `get`/`getAfter`/`exists` adds to the existing group-fund checks.
  - Firestore caps dependent document accesses at **20 per batched request**.
  - The current contribution/payout batch already uses many: fund before and after, event before and after, entry links, plus the account balance rule's own reads.
  - **Before committing to the design, count the accesses with the emulator (P1).**
- Queries:
  - repayments by loan: `fundId == f && loanId == L`;
  - loans by fund: `fundId == f`.
  - Both are equality-only, so no composite index is needed.
- **Deploy:** rules and indexes are production changes on the shared project. They need a diff against live and approval.

**Supabase**
- New table `group_fund_loans`, with the totals and schedule in `doc` only. SQL never computes the outstanding amount (R2.2).
- A migration with RLS, allowlist, purge and realtime.
- Optional `loan_id` column on `group_fund_events`, as an additive `alter`.
- **Order:** the migration must be applied (dry run, then approval) **before** any app build writes loans. Otherwise `rm_client_apply` refuses the whole batch (`docs/SPENDLY-678-group-funds.md`, "Deploys pending").

**Server writers:** none are proposed, so there is no cron and no Netlify function.

---

## 10. UI/UX Integration Points [Recommendation]

- **Fund screen**, below "This month":
  - a **Loan** section showing outstanding principal, interest paid to date, the next projected installment and per-member dues;
  - "Record bank repayment" as the primary action;
  - "View schedule" opens projected against actual.
- **Setup sheet:**
  - a mode toggle (Per member / Total group);
  - participating members (defaulting to the active members);
  - principal, annual rate, tenure, first installment month, optional savings per member;
  - a **live preview** of the installment, per-member dues, total interest and the first and last rows.
- **Month view:**
  - the loan purpose appears like any monthly purpose (paid, partial, unpaid; tap to collect);
  - the savings purpose sits beside it as its own row.
- **Repayment sheet:** amount, date, account (bank/cash only, as today), and principal and interest pre-filled from the suggestion but editable. Show the projected installment for that period for comparison. It never auto-records.
- **History:** "Loan repayment · ₹X (principal ₹p, interest ₹i)". Undo works the same as today.
- **Close loan:** allowed when outstanding is 0. Otherwise it is refused with a clear reason (R1 has no write-off; see Q7).
- **Copy:** state that equal allocation is a calculation convention, not legal liability.
- **Product scope:** this is Expense product UI, so the Ganesh Seva rules don't apply. Use the existing Expense theme tokens and components.

---

## 11. Edge Cases and Risks

| # | Case | Already handled? | Design needed | Rank |
|---|---|---|---|---|
| 1 | Rounding of monthly interest | `roundMoney` everywhere; What-If puts the residue in the last row | Pin `calcVersion`; final row absorbs the residue; test that the sum of principal equals the original principal exactly | P1 |
| 2 | Rounding in equal allocation | No | A deterministic remainder rule (Q4); sum(dues) == installment test | P1 |
| 3 | Partial member payments | **Yes**: `partial` state, summed received | None | P3 |
| 4 | Multiple payments by one member in a month | **Yes**: summed; "Already paid?" warning | Pre-fill from the allocation, not `expectedPerMember` | P3 |
| 5 | Missing or delayed bank repayment | No loan concept | Never auto-record. Show "projected, not recorded" for each period. Interest on the missed period depends on Q3. | P1 |
| 6 | Repayment different from the installment | No | Record the actual amount and its split. Refuse principal above outstanding (`exceeds_outstanding`). The schedule stays frozen. Show the variance. | P1 |
| 7 | Member joins or leaves after the loan starts | Partly: `memberOwesIn` would silently change who owes the loan purpose | Loan participants come **only** from `allocations`. A change needs an explicit admin action with an effective month (append-only). Fund member archive warns but doesn't alter the loan. | **P0** |
| 8 | Editing `expectedPerMember` rewrites past months | **No**: a current limitation (§4) | The loan purpose ignores `expectedPerMember` in favour of the allocation. Lock that field for loan purposes in the form sheet. | **P0** |
| 9 | Loan closure, then a new loan | No | `activeLoanId` cleared on close. The loan purpose is archived (existing archive rule; payouts are still allowed on archived purposes). A new loan gets a new purpose. **Limit:** `maxPurposes = 20` counts archived purposes, so about 9 loan-plus-savings cycles exhaust it (Q6). | P2 |
| 10 | Duplicate submits and retries | **Yes**: event id minted once, create-only, ack drop | The loan create id is minted once too. The loan document is create-only, with totals by `increment()`. | P3 |
| 11 | Reversal of a wrong repayment | **Yes** for money | Reversal copies the loan fields; the rules match them; loan totals are negated. Reversing a member contribution already used by a repayment is refused by the existing held guard. | P2 |
| 12 | Two offline devices both create a loan | Config version check exists | `activeLoanId` set through a literal-version edit, so the second is rejected | P1 |
| 13 | Two offline devices over-repay | Held ≥ 0 rule exists | The rule `outstanding ≥ 0` on the loan document | P1 |
| 14 | Offline and sync failures | **Yes**: outbox, `onLateFailure` toast | None beyond keeping the loan document in the same batch | P3 |
| 15 | Historical integrity | Rebuild and reconcile exist for funds | `reconcileGroupLoan`, and the schedule immutable in the rules | P2 |
| 16 | Document size | Fund members ≤ 200, purposes ≤ 20 | Loan document with a capped tenure (≤ 120 months) and allocations ≤ about 50; well under 1 MiB | P3 |
| 17 | Month query limit (500 events per fund per month) | Bounded | 200 members × (loan + savings) × a few payments could approach 500. Raise the limit or page if needed. | P2 |
| 18 | Rules access budget (20 per batch) | Unknown for the extended batch | Count with the emulator before finalising (§9) | P1 |
| 19 | Net-worth semantics of the loan principal | Held money is already a liability line | Q2 decides whether outstanding principal is also the user's liability. The default proposal is no. | P1 |
| 20 | Savings mistaken as repayment | The separate-purpose guard exists | Savings are never the loan purpose. Moving them requires an explicit transfer. | P2 |

---

## 12. Test Coverage Requirements [Recommendation]

- **`groupLoanMath.test.ts`:**
  - EMI against known values (including 0%);
  - schedule sums (sum of principal == principal; closing == 0);
  - the last-row residue;
  - per-member allocation sums;
  - remainder determinism;
  - `allocationFor` across effective months;
  - the split suggestion;
  - rebuild == stored totals across a mixed sequence (dues, partial dues, repayment, reversal, allocation change).
- **`groupFundWrites.test.ts`:**
  - loan create (one active only);
  - repayment (parts sum, outstanding guard, account leg once);
  - allocation change (append-only, effective month ≥ the current one, explicit);
  - close (outstanding 0);
  - reversal copies the loan fields;
  - deterministic ops on retry.
- **`groupFundMath.test.ts` regression:** non-loan purposes give an identical month summary with and without the new resolver.
- **Store test:** one batch containing the fund, event, entry, loan document and balance ops.
- **Contract test:** the rules allowlists for the loan document and the new event fields.
- **Emulator rules:**
  - a forged loan total;
  - a second active loan;
  - a schedule edit;
  - an allocation rewrite;
  - outstanding below 0;
  - a mismatched reversal;
  - a stale-device double create;
  - the access count fits.
- **Read-model guards** (§8): write hooks, provider switch, listeners off, mapping, cross-user indexes, sync/parity, SQL suites.
- **QA suite** (like `groupFunds.qa.test.ts`): a 10-member loan over 3 months with a partial member, a late bank repayment, an off-schedule amount, a mid-loan member exit with an approved re-allocation, closure, then a new loan. Analytics and net-worth regression included.
- **Read budget** (`lib/groupFundReads.test.ts`): the loan section mounts one bounded listener only when rendered.

---

## 13. Recommended Phase-wise Implementation Plan

One epic, one story at a time, each approved before merge (`docs/AGENT_WORKFLOW.md` §3).

| Phase | Story | Contents |
|---|---|---|
| 1 | Loan model and maths | Types, `groupLoanMath.ts` (schedule, allocation, split, rebuild), the month-summary resolver. Pure, tests only, no persistence. |
| 2 | Write plans | Builders for create, repayment, allocation change, close and reversal; loan fields on events; plan → ops |
| 3 | Persistence and rules | Store, `firestore.rules`, contract and emulator tests, rules access-count check, index overrides. Deploy pending approval. |
| 4 | Read model | `TableSpec`, migration (dry run), allowlist, purge, read switch, guards. Must be live before Phase 5 ships. |
| 5 | UI: setup and loan section | Setup sheet with preview, loan section, schedule view (projected vs actual) |
| 6 | UI: collection and repayment | Month view with allocation dues and savings; repayment mode in the event sheet; history labels; close and new-loan flow |
| 7 | QA and read budget | End-to-end QA suite, read-budget guards, device QA on Spendly Test (emulator) |

---

## 14. Open Questions and Decisions Requiring Confirmation

1. **Jira:** which epic key and stories? Branch naming follows `feature/SPENDLY-<epic>-group-loans`.
2. **Liability:**
   - Is the outstanding bank loan the **user's** liability in net worth, or the group's?
   - Proposal: the group's. Net worth changes only through the existing "held for others" line, and the loan section shows the outstanding amount for information.
3. **Interest on an actual repayment:**
   - (a) The user enters the bank's principal/interest split, pre-filled from a suggestion. This is the recommended option, because banks calculate daily or by their own conventions.
   - (b) The app computes interest strictly as outstanding × monthly rate per elapsed month.
   - Which option?
4. **Rounding remainder** in equal allocation:
   - (a) spread one paisa at a time over sorted member ids;
   - (b) round dues up to the rupee, with the surplus held in the loan purpose;
   - (c) give the remainder to the organiser.
5. **Is the user a participating member** who owes dues? If so, how is their own share recorded: as a contribution from their own account?
6. **Limits:**
   - The maximum tenure (proposal: 120 months).
   - The cap on allocation versions.
   - Whether the closed loan purposes count toward `maxPurposes = 20` (they do today; the alternative is to exempt them or raise the limit).
7. **Closure with a non-zero outstanding** (bank waiver, settlement): out of scope for R1, so closing is refused?
8. **Disbursement:** does the R1 record the loan amount coming **in**? For example, is the bank's disbursement credited to the user's account and paid out to members? Or does the loan start already disbursed, with no account leg? The proposal is no leg in R1, but confirmation is needed.
9. **Per Member mode:** is the principal per member × participants the total, with the schedule computed on the total? Or is each member amortized separately? These differ only by rounding. The proposal is the total.
10. **Allocation change mid-loan:**
    - Are the remaining member dues re-split equally over the new participant set, from the effective month on, using the projected installment?
    - Do past months stay as they were?
