# Group Loan, Phase 4E: Loan Overview and Amortization Schedule

**Follows:** `GROUP_LOAN_PHASE_4A_UI_PLAN.md` (§1 route, §2 "Loan Overview dashboard"/"Amortization schedule," §4 item 3), `GROUP_LOAN_PHASE_4B.md`, `GROUP_LOAN_PHASE_4C.md`, `GROUP_LOAN_PHASE_4D.md`. **Read-only. No disbursement or repayment form was added. No financial builder, Firestore rule, or Supabase file was touched.**

## Navigation — inspected before adding anything

Per the brief's explicit instruction, `shared/config/navigation.ts` and `shared/config/routeRestoration.ts` were read again (not assumed from memory) before writing any route. Both already list `"/group-funds/"` as a **prefix** (trailing slash, matched with `route.startsWith(candidate)`/`clean.startsWith(prefix)`), which covers any further nested segment automatically — confirmed by adding one assertion to each existing test file (`navigation.test.ts`, `routeRestoration.test.ts`) proving `/group-funds/f1/loan` resolves exactly like `/group-funds/f1` already did. **No change was needed in either config file.**

What did need a change: `app/(app)/_layout.tsx`'s `Stack.Screen` list, which enumerates routes by their **file-based name**, not URL — a new file needs its own entry regardless of the shared URL prefix. Added `name="group-funds/[id]/loan"` right after the existing `group-funds/[id]/index` entry.

## What was built

### 1. The existing "Loan" section is now navigable

`app/(app)/group-funds/[id]/index.tsx`'s "Loan" section (added in Phase 4D) previously showed only an acknowledgment line once a loan existed. It now also shows a **"View loan"** button that pushes `/group-funds/${fund.id}/loan`. The "no active loan" / "archived fund" branches are unchanged from 4D.

### 2. `hooks/useGroupFundLoan.ts` (new)

A small, read-only hook: one Firestore `onSnapshot` listener on `users/{uid}/groupFundLoans/{loanId}`, returning `{ loan, loading, error, retry }` — the same `useLoadFailure`/`snapshotErrorHandler`/`forgetSnapshotPath` pieces `useGroupFunds.ts` already uses, so error/retry behavior is consistent with the rest of the app.

**Why Firestore directly, not the read-model switch:** inspected first (not assumed) — `groupFundLoans` has no entry anywhere in `shared/utils/readModelMode.ts`'s collection list, so `useReadModelSource("groupFundLoans")` isn't a configured option today (Phase 3B.3 only built the sync/mapping side; no app read switch was ever wired for this collection, exactly as `GROUP_LOAN_PHASE_4A_UI_PLAN.md` §4 flagged as an open item). The brief's own instruction — "load the authoritative loan data from Firestore using existing store patterns" — matches this directly: Firestore is the only source, which is also the strictest possible reading for a collection whose data integrity the brief is especially careful about.

### 3. `app/(app)/group-funds/[id]/loan.tsx` (new)

Loads the fund the same resilient way `[id]/index.tsx` already does (the read-model-aware `useGroupFunds()` list, with a direct `loadGroupFund` fallback for a just-created fund the list hasn't caught up with yet — copied verbatim, not reinvented), then loads the loan via `useGroupFundLoan(fund?.activeLoanId)`.

**Sections, in order:**
1. **Loan overview** — sanctioned principal, interest-bearing principal, disbursed so far, remaining to disburse, annual rate, tenure, monthly installment, and **actual** outstanding (`loan.totals.outstanding`) — every one of these is a field already on the loan document, displayed as-is.
2. **Repayment progress (actual)** — `totals.principalRepaid`, `totals.interestPaid`, and (only when non-zero) the organiser-advance-owed figure (`advanced − advanceRepaid`) — all stored totals, explicitly subtitled "From real bank repayments, not the projection below."
3. **Projected amortization schedule** — every row of `loan.schedule` (the full, frozen table — nothing truncated, unlike Phase 4D's sheet preview, since this screen's whole purpose is to show the complete schedule), each with its installment #, period, principal, interest, payment and **projected** closing balance. Explicitly subtitled "Frozen at setup" and carries its own line: *"Never evidence of an actual payment — compare against 'Repayment progress' above for what's actually happened."*
4. **Participants and allocations** — every entry in `loan.allocations`, showing its effective period, the member names (resolved from `fund.members`, the same lookup-by-id pattern `[id]/index.tsx`'s own `accountName` helper already uses), who approved it and when, and its note if any.

### 4. Loading / empty / error states

- Fund still resolving (list not loaded yet, or a just-created fund not yet in the list) → spinner.
- Fund not found → `EmptyState`.
- Fund found but **no active loan** (e.g. navigated here with a stale link after the loan closed and `activeLoanId` was cleared, or any other edge case) → a dedicated `EmptyState`, not a crash or a blank screen.
- Loan listener error → `ErrorState` with retry wired to the hook's own `retry()`.
- Loan still loading → spinner.

## Financial-data correctness — the review this phase explicitly asked for

Every figure on this screen was traced back to its exact source before writing the component, and is restated here for review:

| Shown as | Comes from | Computed here? |
|---|---|---|
| Sanctioned / interest-bearing principal, rate, tenure, monthly installment | `loan.sanctionedPrincipal` / `.interestBearingPrincipal` / `.annualRatePct` / `.tenureMonths` / `.installment` | **No** — read directly, frozen at creation |
| Disbursed so far | `loan.totals.disbursedPrincipal ?? 0` | **No** — the `?? 0` is display-only for "missing = nothing recorded" (the field's own documented meaning); never assumed to equal the sanctioned amount |
| Remaining to disburse | `Math.max(0, loan.sanctionedPrincipal - disbursed)` | **A plain subtraction of two already-authoritative stored numbers**, not a projection or a re-derivation of anything the backend computes differently — there is no dedicated stored field for this, and the alternative (not showing it at all) would leave requirement 2's own "remaining disbursement amount" unmet. The `Math.max(0, …)` guard is purely defensive against a display artifact; `buildLoanDisbursement`'s own `exceeds_principal` check already prevents the underlying data from going negative. |
| **Outstanding (actual)** | `loan.totals.outstanding` | **No — never derived from the schedule.** This is the single correctness rule the brief called out by name ("never calculate actual outstanding principal from the projected schedule"), and it is followed exactly: the schedule's own `closing` column is shown only inside the schedule table itself, labeled "projected closing," and is never read anywhere else on this screen. |
| Principal repaid / interest paid / advance owed | `loan.totals.principalRepaid` / `.interestPaid` / `(advanced ?? 0) - (advanceRepaid ?? 0)` | **No** — stored totals, built only from actual repayment events (per the data model's own invariant) |
| Every schedule row (principal, interest, payment, projected closing) | `loan.schedule[i]` | **No** — the frozen projection, read as-is |
| Total projected interest / total projected payment (shown in the schedule section's subtitle) | `loan.schedule.reduce((sum, row) => sum + row.interest, 0)` / same for `payment` | **A sum of the frozen schedule's own already-computed per-row values** — not a call to `projectGroupLoanSchedule`/`projectGroupLoan` (which would re-derive the schedule from the loan's stored terms and `calcVersion`). Summing the stored rows directly was chosen deliberately: it can never diverge from what's actually frozen and shown, even if a future `calcVersion` bump changed how a *new* loan's schedule is generated — re-running today's formula against an old loan's terms would not have that same guarantee, however currently equivalent the two approaches are at `calcVersion` 1. |
| Participant names | `fund.members` looked up by id from `loan.allocations[i].memberIds` | **No** — existing fund data, the same source Phase 4D's participant picker already used, confirmed reliable the same way |

**No new calculation utility was written.** The only arithmetic added anywhere in this phase is the two items marked above (a bounded subtraction and a reduce over already-frozen rows), both presentation-layer aggregation of already-authoritative numbers, not new financial logic.

## Files changed

| File | Change |
|---|---|
| `hooks/useGroupFundLoan.ts` | **New.** Read-only Firestore listener for one loan document |
| `app/(app)/group-funds/[id]/loan.tsx` | **New.** The Loan Overview screen |
| `app/(app)/group-funds/[id]/index.tsx` | +5 lines: the "Loan" section's active-loan branch now has a "View loan" button (on top of Phase 4D's own 26-line addition) |
| `app/(app)/_layout.tsx` | +7 lines: the new route's `Stack.Screen` registration |
| `shared/config/navigation.test.ts` | +2 lines: one new assertion proving the existing prefix covers the nested route (no production code change) |
| `shared/config/routeRestoration.test.ts` | +2 lines: same, for route restoration |
| `docs/GROUP_LOAN_PHASE_4E.md` | **New**, this document |

No builder in `shared/utils/groupFundWrites.ts` or `shared/utils/groupLoanMath.ts`, no Firestore rule, no Supabase file, and no existing Group Fund behavior was touched.

## One real bug caught during implementation

`GroupFund.activeLoanId` is typed `string | null | undefined` (not just `string | undefined`) — passing `fund?.activeLoanId` straight to `useGroupFundLoan(loanId: string | undefined)` failed to typecheck (`TS2345`). Fixed with `fund?.activeLoanId ?? undefined` before the first clean typecheck run; caught by the compiler, not shipped even transiently in a passing state.

## Validation results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0, no errors** (after the fix above) |
| Navigation/route-restoration + Group Loan builder/validation suites | `npx vitest run shared/config/navigation.test.ts shared/config/routeRestoration.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundWrites.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts` | **6 files, 127/127 passed** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,624/9,624 passed** |

No new test file was added (consistent with every prior UI phase this epic — this repo has no screen/hook render-test harness); the two existing navigation tests were extended with one assertion each rather than a new file, since they already covered the right prefix-matching function.

## Unresolved issues / manual QA still required

1. **No manual device/Expo-web QA was performed this session** — same standing convention as every prior UI phase. Specifically worth the user's own check:
   - "View loan" navigates correctly and back navigation returns to the fund screen.
   - The overview renders sensibly for a brand-new loan (zero disbursed, zero repaid) — the "Not yet disbursed" and empty advance-owed states should read clearly, not as blank gaps.
   - A long schedule (up to 120 rows, the tenure limit) scrolls acceptably inside `PageShell`.
   - The `useGroupFundLoan` listener correctly reflects a change made elsewhere (e.g. a disbursement recorded via `disburseLoan`, once a future phase calls it) without needing to leave and re-enter the screen.
2. **`disburseLoan`/`recordLoanRepayment` (Phase 4C) still have no UI caller.** This screen only displays their effects once they exist; it does not call them. Still explicitly out of scope, per this phase's own restriction.
3. **Member-wise contribution summaries (Phase 4A's §2 item 4) are not part of this screen** — correctly scoped to a later phase (4F per the plan's sequence), since it's a materially different data source (ordinary `contribution` events on the repayment purpose) from anything shown here.

**Stopping here, as instructed. Not starting Phase 4F. Waiting for review.**
