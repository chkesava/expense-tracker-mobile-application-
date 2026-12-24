# Group Loan, Phase 4A: UI Architecture Audit and Implementation Plan

**Follows:** every backend phase (`GROUP_LOAN_PHASE_1`/`2`/`2.1`/`2.2`/`3A*`/`3B*`), which is the source of truth for every number, status, and operation named below. **This is a plan only. Nothing was implemented, no screen or component was added or changed.**

## 0. What exists today (audited directly, not assumed)

### Screens
- `app/(app)/group-funds/[id].tsx` (430 lines) — the only Group Fund screen. Shows: held-for-others total, collected/paid-out/opening stats, the month-tracker (`GroupFundMonthSection`), a by-purpose breakdown, the accounts-held section, and the newest-25 history with undo. A "More" action sheet (`appDialog.actionMenu`) holds the secondary operations (past payout, opening balance, move between purposes/accounts, edit, archive).
- No list-page route exists: funds are listed inside `app/(app)/ledger.tsx` via `GroupFundsList`, which pushes to `/group-funds/[id]`.
- **Zero Group Loan screens exist.** Confirmed by direct search: `buildCreateGroupLoan`, `buildLoanDisbursement`, `buildLoanRepayment`, `buildLoanRepaymentCorrection` have no caller anywhere in `hooks/`, `components/`, `app/`, or `services/` — only `buildReversal` is used, by the *generic* fund `reverse()` action, unrelated to loans. This matches every prior phase's own finding (3A, 3B.2) and is reconfirmed here.

### Components (`components/groupFunds/`)
| File | Role | Reusable for loans? |
|---|---|---|
| `GroupFundFormSheet.tsx` | Create/edit a fund: name, members, purposes, cadence | Pattern to copy for "Create Loan", not the component itself (a loan isn't a fund-edit) |
| `GroupFundEventSheet.tsx` | One sheet, mode-switched (`contribution`\|`payout`\|`pastPayout`\|`opening`\|`transfer`\|`move`) for every money-entry form | **Directly extendable**: add loan-aware modes, or a sibling sheet following its exact shape (amount/date/account/purpose fields, `newEventId`, `checkMemberMonth`) |
| `GroupFundBackfillSheet.tsx` | Record several past months' dues in one sitting, one batch per row | Reusable **pattern** for "member-wise contributions" catch-up, if ever needed for loan dues |
| `GroupFundMonthSection.tsx` | Who paid this month, by purpose, via `useGroupFundMonth` + `groupFundMonthSummary` | **Directly reusable** for "member-wise contributions toward the loan" — a loan's repayment purpose is a purpose like any other |
| `GroupFundAccountsSection.tsx` | Which accounts this fund's held money sits in | Not loan-specific; unaffected |
| `GroupFundsList.tsx` | The list row component shown on the ledger tab | A future loan summary chip on this row is possible, out of scope here |

### Hooks
- `hooks/useGroupFunds.ts` — list of funds, via `useReadModelSource("groupFunds")` (firestore/shadow/supabase switch), R4.3a-compliant (never the write source).
- `hooks/useGroupFundHistory.ts` — paginated event history, `readGroupFundHistoryPage`/`shadowCompareGroupFundHistoryPage` (the read-model path), `GROUP_FUND_HISTORY_PAGE_SIZE` window.
- `hooks/useGroupFundMonth.ts` (used by `GroupFundMonthSection`) — one month's events for the "who paid" view.
- `hooks/useGroupFundActions.ts` — the **ordinary write action** pattern: a single `run(scope, successMessage, build, fundId, eventId)` wrapper around `loadGroupFund` (Firestore, never the copy) → `commitGroupFundWrite` (outbox) → `writeSavedMessage` toast; every builder (`buildContribution`, `buildPayout`, …) is pure and imported directly. **No loan builder is wired into this hook today.**
- `hooks/useGroupLoanAdvanceActions.ts` (built in Phase 3B.2) — the **trusted-backend action** pattern: `repayWithAdvance`, `reverseAdvanceRepayment`, `correctRepayment`, each going straight to the Netlify function (online-only, no outbox), with its own guard (`guardGroupLoanAdvanceOp`) and remote client (`requestGroupLoanAdvanceOp`). **Already built, already tested, currently called from nowhere** — exactly the gap this phase plans to close for three of the six screens below.
- `hooks/useGhostMoney`, `useDisplayCurrency`, `useAccounts`, `useAccountTypes`, `useAuth`, `useLoadFailure` — generic, already used by the fund screen, apply unchanged to loan screens.

### Design system / shared UI
`PageShell`, `PageHeader`, `Section`/`MetaLabel`/`FinancialAmount` (`components/dashboard/primitives`), `Button`, `Chip`, `Input`, `CurrencyPrefix`, `Modal`, `SheetActions`, `EmptyState`, `ErrorState`, `LoadingState`, `appDialog` (confirm/action-menu), `useTheme`. All screens below reuse these exactly as the existing fund screen does — no new primitive is proposed.

### Data model (authoritative; nothing here is invented)
- `GroupLoan` (`shared/types/groupFundLoan.ts`): `sanctionedPrincipal`, `interestBearingPrincipal`, `annualRatePct`, `tenureMonths`, `method`, `installment`, **`schedule`** (frozen at creation by `projectGroupLoan` — the *projected* amortization table), `allocations`, `totals` (`principalRepaid`, `interestPaid`, `outstanding`, `advanced?`), `status` (`active`\|`closed`), `version`.
- A loan has its own two fund purposes: a `proceeds` purpose (disbursement only, bank-only per Phase 2.1) and a `repayment` purpose (ordinary member dues, exactly like any other monthly purpose).
- Loan money-movement events live in `groupFundEvents` (same collection, same shape as every other fund event), tagged via `loanFields`/`advanceAmount` — **not a separate collection**; the Supabase mapping added in Phase 3B.3 confirms this (`group_fund_events` already carries them; `group_fund_loans` holds only the loan document's own totals/schedule).
- **Two genuinely different kinds of "payment" exist, and the brief's requirement to keep them visually distinct maps directly onto this model, not onto any new concept:**
  1. **Member dues** — ordinary `contribution` events against the repayment purpose (money *into* the fund, from members). Existing infrastructure (`GroupFundMonthSection`, `groupFundMonthSummary`) already tracks these.
  2. **Actual bank repayments** — the loan's own `payout`-kind events with `loanFields`/`advanceAmount` (money *out* of the fund, to the bank), which move `GroupLoan.totals` and only ever happen through `buildLoanRepayment`/the trusted-backend ops.
  A screen that conflates these (e.g., counts member dues as if they were the bank installment) would misstate the loan's actual progress — this is the single most important invariant for every screen below.

## 1. Screen structure and navigation

Expo Router already has a precedent for a dynamic segment containing a further dynamic child (`app/(app)/spending/[category]/[sub].tsx`). Proposed structure, converting the existing file into a folder (same route, same behavior) and adding one sibling:

```
app/(app)/group-funds/
  [id]/
    index.tsx      ← current [id].tsx, moved, UNCHANGED in content/behavior
    loan.tsx       ← NEW: Loan Overview dashboard (screens 2-6 below live as sections/sub-views here, not six separate routes)
```

**Only one new route** (`/group-funds/[id]/loan`) is proposed, not six. Rationale: amortization schedule, member-wise contributions, actual repayments, and history/corrections are all *views of the same loan*, exactly the way the existing fund screen already composes "by purpose," "accounts," and "history" as sections of one screen rather than separate routes. A single scrollable screen with clearly separated `Section`s (schedule, member dues, bank repayments, corrections) matches the established Group Fund pattern and avoids a six-deep screen stack on a phone.

**Entry point:** on `[id]/index.tsx` (today's screen), when `fund.activeLoanId` is set, add one `Section` (or a line inside the existing "By purpose" section, next to the repayment purpose) with a "View loan" affordance that pushes `/group-funds/${fund.id}/loan`. When no loan is active, the same slot shows a "Start a loan" primary action (visible only when `!fund.activeLoanId`, mirroring the archived/active conditional pattern already used for the contribution/payout buttons).

**Create Loan flow:** a new sheet, not a new route — `GroupFundLoanFormSheet.tsx`, opened from the same slot, following `GroupFundFormSheet.tsx`'s exact shape (a `Modal` + `SheetActions` form, `newKey`-style id minting, client-side validation before submit). This matches how "create" already works for funds themselves (a sheet on the list, not a dedicated route) and is cheaper to build than a new screen.

## 2. Data flow (per section, with exact existing/new pieces named)

| Section | Read | Write | New? |
|---|---|---|---|
| **1. Create Loan** | `fund` (already loaded by `[id]/index.tsx` and passed down or reloaded via `useGroupFunds`) | `buildCreateGroupLoan` (ordinary outbox write, like `createFund`) | New hook method `createLoan` on `useGroupFundActions` (or a new `useGroupLoanActions` alongside it — see §4) |
| **2. Loan Overview dashboard** | The loan document — needs a new `useGroupLoanHistory`-style load, or simplest: extend `useGroupFunds`'s fund object to carry the active loan (a second small read, same pattern as `loadGroupFund` for writes) | none (read-only) | New hook: `useGroupFundLoan(fundId, loanId)` (mirrors `useGroupFunds`'s read-model-switch pattern, but for one loan doc) |
| **3. Amortization schedule** | `loan.schedule` — already a frozen array on the loan document, **no computation needed in the UI** | none | A presentational table/list component only; no new read |
| **4. Member-wise contributions** | `useGroupFundMonth` + `groupFundMonthSummary`, scoped to the loan's repayment `purposeId` — **identical infrastructure to the existing by-purpose/month view**, just a loan-aware entry point into it | `addContribution` (existing `useGroupFundActions` action, unchanged) via the existing `GroupFundEventSheet` ("contribution" mode, purpose pre-selected to the loan's repayment purpose) | No new read/write primitive; only a loan-scoped presentation wrapper |
| **5. Actual bank repayments** | A filtered slice of the same event history already loaded by `useGroupFundHistory` (filter by `purposeId === loan.purposeId` and loan-tagged kinds), or a dedicated loan-event query if the volume ever justifies it | `repayWithAdvance` (**existing**, `useGroupLoanAdvanceActions`, for the advance case) **and** a new ordinary `recordLoanRepayment` (plain `buildLoanRepayment`, no advance — currently has no hook at all, see §4) | One new hook method (plain repayment); the advance path is already built and only needs wiring |
| **6. Loan history and corrections** | Same filtered event slice as §5, plus the loan's own `version`/`status` for the "closed loan" gate | `reverseAdvanceRepayment`, `correctRepayment` (**existing**, `useGroupLoanAdvanceActions`) | No new write primitive — wiring only |

## 3. Component reuse plan

- **`GroupFundEventSheet`**: extend its existing mode union with `"repayLoan"` (plain) and reuse its amount/date/account fields; `"repayLoan"` with an advance toggle can either be a variant of the same sheet or route to a loan-specific sheet when `input.advance` needs its own field — a UX call to make during implementation, not a data-model one (the backend already accepts `advance` as an optional field on the same `LoanRepaymentInput`).
- **`GroupFundMonthSection`**: reused as-is for member dues, scoped to the loan's repayment purpose — pass `fund` and let the existing purpose/month logic do the rest; no fork needed since a loan's repayment purpose is a normal purpose.
- **`FinancialAmount`/`Section`/`MetaLabel`**: used for every number on every new screen, exactly as today — this is also how "projected vs actual" gets visually distinguished without inventing new UI language: the schedule table (projected) sits in its own `Section` with a "Projected" subtitle/muted tone, while the bank-repayments list (actual) uses the same event-row pattern (`describeGroupFundEvent`-style) the existing History section already uses, so a user who already knows the fund screen immediately recognizes which list is which.
- **`appDialog.show`/`actionMenu`**: reused for "undo this repayment"/"correct this repayment" confirmations, matching the existing `onEventPress` confirm-then-call pattern in `[id]/index.tsx` exactly (message copy changes, mechanism doesn't).
- **New components needed** (presentational only, no new financial logic):
  - `GroupFundLoanFormSheet.tsx` — create loan form (principal, rate, tenure, mode, first period, member allocation) — the one genuinely new, moderately complex form.
  - `GroupLoanScheduleSection.tsx` — renders `loan.schedule` as a simple table/list (installment #, period, opening, interest, principal, payment, closing) — pure presentation of already-computed numbers.
  - `GroupLoanRepaymentSheet.tsx` (or an extended `GroupFundEventSheet` mode) — records a real bank repayment, with an optional advance field, calling either `recordLoanRepayment` (plain) or `repayWithAdvance` (existing) depending on whether an advance is entered.
  - A small `GroupLoanStatusBadge`/chip for active/closed, reusing `Chip` (no new primitive).

## 4. Missing client-side integration points (the actual gap this phase exists to close)

1. **No hook calls any "plain" loan builder at all** — `buildCreateGroupLoan`, `buildLoanDisbursement`, `buildLoanRepayment` (without advance), `buildLoanRepaymentCorrection`'s non-trusted-backend callers. These need new methods, most naturally added to `useGroupFundActions` (same `run()` wrapper, same outbox path — they are ordinary writes, not trusted-backend ones) rather than a parallel hook, since they share every mechanical detail (`loadGroupFund` first, `newEventId`, `commitGroupFundWrite`) with the fund's existing actions.
2. **`useGroupLoanAdvanceActions` (Phase 3B.2) is fully built and tested but called from nowhere.** This phase's screens 5 and 6 are literally its intended callers — the main "wire it up" work is here, not new logic.
3. **No hook loads a single `GroupLoan` document for display.** `loadGroupFund`/`loadGroupFundLoan` exist in `services/groupFunds/groupFundStore.ts` (confirmed used by the trusted-backend function's own `readCurrent`), but no *hook* wraps `loadGroupFundLoan` for a screen the way `useGroupFunds` wraps the funds list. A `useGroupFundLoan` hook (read-model-switch-aware, matching `useGroupFunds`'s own conventions) is a new but small piece.
4. **No existing history read is loan-scoped.** `useGroupFundHistory` returns every event for a fund; screens 5/6 need either a client-side filter on its existing output (cheapest, reuses the hook unchanged) or a loan-specific query — a decision for implementation, not architecture (the read-model mapping already carries everything needed either way).
5. **No UI distinguishes `advanceAmount`-carrying events from plain ones.** `describeGroupFundEvent`/`GROUP_FUND_EVENT_LABELS` (used by the existing history list) would need a small, additive extension to say "with ₹X advance" when present — a presentation change only, no new calculation (the number already exists on the event).

## 5. Preserving existing behavior

- `[id]/index.tsx`'s current content and every existing action (`createFund`, `editFund`, `addContribution`, `recordPayout`, `recordOpening`, `movePurpose`, `moveAccount`, `recordPastPayout`, `recordBackfill`, `reverse`) is untouched — the file only moves to `index.tsx` inside a new folder; a route-only refactor, not a behavior change.
- `GroupFundsList`, `GroupFundAccountsSection`, `GroupFundBackfillSheet` are not touched by any of the above.
- Every new write still goes through `commitGroupFundWrite`/`commitMutations` (ordinary ops) or the existing trusted-backend path (advance ops) — no new write mechanism, no parallel ledger, no UI-side recalculation of `totals`/`schedule`/`outstanding` (all of it is already computed server-side or client-builder-side and simply displayed, per CLAUDE.md's standing rule and R4.1).
- Non-loan funds (no `activeLoanId`) see literally nothing different: the new "View loan"/"Start a loan" slot is conditional, and `loan.tsx` is unreachable without a loan id.

## 6. Implementation sequence (proposed, for the next approval)

1. **4B — Route refactor only**: move `[id].tsx` → `[id]/index.tsx`, zero behavior change, verified by existing manual QA convention (no automated screen tests exist in this repo, per `AGENT_WORKFLOW.md`/memory).
2. **4C — Ordinary loan write actions**: add `createLoan`, `disburseLoan`, `recordLoanRepayment` (plain) to `useGroupFundActions` (or a sibling `useGroupLoanActions`, decided during implementation based on which keeps the file more readable), reusing `run()` exactly. Unit-testable the same way every existing action's `build` function already is (the builders themselves are already fully tested; the hook layer has no test precedent in this repo, matching the project's "hooks rely on manual QA" convention noted in Phase 3B.2).
3. **4D — Create Loan sheet + entry point**: `GroupFundLoanFormSheet`, the "Start a loan"/"View loan" slot on `[id]/index.tsx`.
4. **4E — Loan Overview + Amortization schedule**: `loan.tsx` route, `useGroupFundLoan` hook, `GroupLoanScheduleSection`.
5. **4F — Member-wise contributions**: reuse `GroupFundMonthSection` scoped to the repayment purpose, inside `loan.tsx`.
6. **4G — Actual bank repayments + corrections (wires up existing 3B.2 work)**: the filtered event list, `GroupLoanRepaymentSheet`, wiring `useGroupLoanAdvanceActions`'s three methods to real buttons/confirmations for the first time.

Each step stays independently shippable and reviewable, matching this project's standing "one story at a time, approve before merging" workflow.

## 7. Open questions for the next approval (not decided here)

- Does "repay with/without advance" live in one sheet with a toggle, or two entry points? (No data-model impact either way.)
- Does the bank-repayments list need its own paginated query, or is filtering `useGroupFundHistory`'s existing page sufficient at expected loan volumes (a handful of repayments per loan, not hundreds)?
- Should `useGroupLoanAdvanceActions`'s methods move into `useGroupFundActions` for a single action surface, or stay separate given their fundamentally different write path (outbox vs. online-only trusted backend)? Current lean: **keep them separate**, since conflating an offline-capable action with an online-only one in the same hook risks hiding that distinction from a future maintainer.

**Stopping here, as instructed. No implementation in this phase. Waiting for review.**
