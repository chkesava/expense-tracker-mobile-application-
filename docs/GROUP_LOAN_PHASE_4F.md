# Group Loan, Phase 4F: Member-wise Contributions and Dues

**Follows:** `GROUP_LOAN_PHASE_4A_UI_PLAN.md` (§2 "Member-wise contributions," §4 item 4), `GROUP_LOAN_PHASE_4B.md`–`4E.md`. **No bank disbursement or repayment form was added. No financial builder, Firestore rule, or Supabase file was touched** — confirmed by `git status`: neither `shared/utils/groupFundWrites.ts` nor `firestore.rules` nor anything under `supabase-readmodel/` appears in this phase's diff.

## What was inspected first

- `components/groupFunds/GroupFundMonthSection.tsx` + `shared/utils/groupFundMath.ts`'s `groupFundMonthSummary`/`memberContributionStatus`/`memberMonthStatus` — the existing "who paid this month" machinery.
- **The key finding, confirmed by reading the code rather than assuming**: `memberContributionStatus` only considers purposes with `typeof p.expectedPerMember === "number" && p.expectedPerMember > 0`. `buildCreateGroupLoan` (unchanged, inspected again) creates the loan's repayment purpose with **no `expectedPerMember`** — its "expected" amount isn't a fixed per-purpose number at all; it's the loan's own installment for that month, split across whichever allocation is effective, and that split can change over time as allocations change. The existing monthly tracker would silently skip a loan's repayment purpose entirely, not merely compute it wrong. This confirms Phase 4A's own open question (§7): a thin, loan-aware variant was genuinely needed, not optional.
- `shared/utils/groupLoanMath.ts`'s `allocationFor`/`memberDuesFor` — already exactly "the loan's effective allocation for a period," built and tested in an earlier phase (Phase 2's amortization engine). Requirement 1 ("expected... based on the loan's effective allocation for that period") and requirement 6 ("respect effective-dated allocations; never rewrite historical member allocations") are **already fully solved by this existing function** — confirmed by its own doc comment and its existing test coverage (`"an appended change leaves earlier months and allocations exactly as they were"`).
- `memberMonthStatus` (in `groupFundMath.ts`) — already does exactly the "received" half of the job (scans contribution/reversal events for one member, one purpose, one period; already handles several partial payments and reversed ones) **independently of whether the purpose has an `expectedPerMember` set** (it only reads `purpose?.expectedPerMember` for its own `expected` field, which this phase deliberately overrides, never for the `received` aggregation itself).

## What was built

### 1. `shared/utils/groupLoanMath.ts` — one new pure function, composing two existing ones

```
groupLoanMemberDues(loan, fund, monthEvents, period)
  → { period, dues, rows: [{ memberId, expected, received, pending, state }], expectedTotal, collected, pending }
```

It does not re-implement either half:
- **Expected** comes from `memberDuesFor(loan, period)` (existing, unchanged) — the frozen schedule row's payment for `period`, split equally across whichever `GroupLoanAllocation` is in force (`allocationFor`, existing, unchanged). Before the first allocation or installment, `dues` is `null` and `rows` is empty — never a fabricated number.
- **Received** comes from `memberMonthStatus(fund, monthEvents, memberId, loan.purposeId, period)` (existing, unchanged) for each member in that period's allocation — scoped to `loan.purposeId` explicitly, so an ordinary contribution to a *different* purpose is never counted toward the loan.
- **State** (`paid`/`partial`/`unpaid`) uses the exact same threshold `groupFundMonthSummary` already uses (`pending ≤ 0.005` → paid, `received > 0.005` → partial, else unpaid) — not a new rule, the same one copied in spirit from the existing function (that function's own threshold isn't itself exported as a helper, so this is the same two-line ternary restated, not a new policy).

**Five new tests** in `shared/utils/groupLoanMath.test.ts` (40 total in that file now, up from 35), covering: the expected split for a plain month, several partial contributions in one month summing correctly, a reversed contribution not counting as received, an appended allocation never moving an earlier month's dues (requirement 6, directly tested), and the before-the-first-allocation empty case.

### 2. `components/groupFunds/GroupFundLoanDuesSection.tsx` (new)

Modeled directly on `GroupFundMonthSection.tsx` — the same month-stepper, the same row layout, the same `Chip` state coloring, the same accessibility-label shape — with one substitution: `groupLoanMemberDues` in place of `groupFundMonthSummary`. Reusing the *existing* `useGroupFundMonth(fund.id, period, fund.version)` hook for the month's events (the same bounded `fundId == f and period == M` query `GroupFundMonthSection` already relies on) — no new Firestore query was written.

Titled "Member dues," subtitled **"What members owe the fund toward this loan — not the bank repayment itself"** — the plain-language half of requirement 7's distinction; the other half is structural (see §4 below).

### 3. Recording a contribution — the existing flow, not a new one

`onCollect` on the new section opens the **existing, unmodified** `GroupFundEventSheet` in its existing `"contribution"` mode, pre-selected to `{ memberId, purposeId: loan.purposeId, period, amount: pending }`, submitting through the **existing, unmodified** `actions.addContribution` (built long before this epic, used by the main fund screen's own contribution flow). Requirement 4 ("using the existing Group Fund contribution/outbox flow") is satisfied literally — no new write path, no new hook action, no new builder call was added anywhere in this phase.

**One existing behavior, not changed here, worth stating plainly for review:** `GroupFundEventSheet`'s contribution mode lets the user re-pick the purpose from a chip row of every active purpose on the fund (not locked to the one passed in `initial`) — this is how the sheet already behaves for every other purpose on the main fund screen, unmodified here. If an organiser manually switches away from the loan's purpose while this sheet is open from the Loan screen, the contribution is recorded against whatever purpose they picked — correctly, for that purpose — it simply wouldn't count toward the loan's dues shown here, the same way switching the purpose already behaves everywhere else in the app today. Locking the purpose selector would mean modifying the shared `GroupFundEventSheet` component used by `[id]/index.tsx` and `GroupFundBackfillSheet` too; per the brief's own caution about touching shared pieces beyond a genuine need, this was left as-is rather than risking a change to a component several other screens depend on.

### 4. Wired into the Loan Overview screen (`app/(app)/group-funds/[id]/loan.tsx`)

The new section sits between "Loan overview" and "Repayment progress (actual)." The screen already (Phase 4E) shows the loan's own stored `totals` (actual bank progress) in a clearly separate section with its own subtitle ("From real bank repayments, not the projection below"); `GroupFundLoanDuesSection` never reads or renders anything from `loan.totals` or `loan.schedule` — **the two kinds of "payment" are structurally two different sections, built from two different data sources (ordinary fund events vs. the loan's own stored totals), not merely two labels on the same number.** This is requirement 7's structural half.

## Accounting behavior — the specific things this phase must never do, and how each is avoided

| Restriction | How it's satisfied |
|---|---|
| Do not treat member contributions as bank repayments | A member's contribution is an ordinary `contribution`-kind `GroupFundEvent` on the loan's repayment purpose — the exact same event kind and builder (`buildContribution`, via `addContribution`) every other Group Fund purpose already uses. It is never a `payout`, never carries `loanFields`/`principalPart`/`interestPart`/`advanceAmount`, and never touches `groupFundLoans/{loanId}` in any way. |
| Do not automatically reduce loan principal when a member contributes | `addContribution`'s builder (`buildContribution`, unmodified, inspected again this phase) writes only the fund's held totals and the purpose's own bucket — it has no parameter for and no code path that touches a `GroupLoan` document. A contribution recorded from this screen cannot reach `loan.totals.outstanding`/`principalRepaid` even in principle, since nothing in the call chain references the loan document at all after `groupLoanMemberDues` finishes computing what to *display*. |
| Do not modify loan schedule or actual outstanding calculations | `groupLoanMemberDues` only *reads* `loan.schedule`/`loan.allocations` (via `memberDuesFor`); it returns a new, separate object and performs no write of any kind. `loan.totals.outstanding` is read nowhere in this phase's own new code at all (only Phase 4E's overview section reads it, unchanged). |
| Reuse existing monthly tracker and contribution builders wherever possible | `useGroupFundMonth`, `memberMonthStatus`, `allocationFor`, `memberDuesFor`, `GroupFundEventSheet`, `addContribution` — all reused unmodified. The only new code is the one composing function and one presentational component. |
| Scope contributions to the loan's repayment purpose | Every read (`memberMonthStatus(..., loan.purposeId, ...)`) and the sheet's pre-selected `initial.purposeId` are both explicitly the loan's own `purposeId` — never a generic "any purpose" aggregation. |

## Files changed

| File | Change |
|---|---|
| `shared/utils/groupLoanMath.ts` | +60 lines: one new import line, `GroupLoanMemberDueRow`/`GroupLoanMonthDues` types, `groupLoanMemberDues` |
| `shared/utils/groupLoanMath.test.ts` | +69 lines: 5 new tests, 2 new fixtures (`fund`, `contribution`) scoped to their own `describe` block |
| `components/groupFunds/GroupFundLoanDuesSection.tsx` | **New** |
| `app/(app)/group-funds/[id]/loan.tsx` | +~30 lines: imports, account/action hooks, the new section, the contribution sheet and its submit handler — Phase 4E's own sections and figures are otherwise unchanged |
| `docs/GROUP_LOAN_PHASE_4F.md` | **New**, this document |

No change to `shared/utils/groupFundWrites.ts`, `shared/utils/groupFundMath.ts`, `firestore.rules`, any Supabase file, `hooks/useGroupFundActions.ts`, or `GroupFundEventSheet.tsx`/`GroupFundMonthSection.tsx` (both read, neither modified).

## Validation results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** (after fixing a missing required `actorUid` field in a new test fixture — caught by the compiler before any test run) |
| Related suites | `npx vitest run shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundWrites.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts shared/config/navigation.test.ts shared/config/routeRestoration.test.ts` | **7 files, 157/157 passed** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,629/9,629 passed** (+5 from this phase's new tests, 9,624 → 9,629) |

No disallowed file was touched — confirmed no genuine requirement for a Firestore rule, Supabase, or remote-settings change arose, so nothing of the kind was attempted (the brief's "stop and report before making such changes" clause did not come up).

## Unresolved issues / manual QA still required

1. **No manual device/Expo-web QA was performed this session** — same standing convention as every prior UI phase in this epic. Specifically worth the user's own check:
   - The month stepper on "Member dues" defaults to the current month (or the loan's first period, if the loan started in the future) and steps correctly; it should never allow going before `loan.firstPeriod`.
   - Recording a contribution from this screen updates the row's state (paid/partial/unpaid) live, the same way `GroupFundMonthSection` already does on the main fund screen.
   - A loan with a later allocation change (fewer/more participants) correctly shows the smaller/larger member list only from that allocation's effective month onward.
2. **The purpose-selector-is-not-locked behavior** (§3) is an existing, unmodified characteristic of `GroupFundEventSheet`, not something introduced this phase — flagged for the user's awareness, not as a defect to fix here.
3. **"Historical... summaries" (requirement 5)** is satisfied by letting the organiser step back through months via the same stepper UX the rest of the app already uses for this purpose — there is no separate multi-month-at-once summary view. If a different shape (e.g., a running total across several months at a glance) is wanted, that would be a new, explicitly-scoped follow-up, not something assumed here.
4. **Disbursement and bank-repayment forms remain unbuilt** — unchanged from Phase 4E, still explicitly out of scope.

---

## Correction: locking the contribution purpose (post-review)

The review that followed this phase's first pass identified that §3's noted gap — `GroupFundEventSheet`'s purpose chip row was still switchable even when opened from the Loan screen, pre-selected only via `initial` — should be closed with a minimal, backward-compatible fix rather than left as a known characteristic. This correction does exactly that.

### What was inspected

`components/groupFunds/GroupFundEventSheet.tsx` in full, and both of its callers (confirmed by `grep` — there are exactly two: `app/(app)/group-funds/[id]/index.tsx` and `app/(app)/group-funds/[id]/loan.tsx`). The purpose picker is one `chipRow(sourcePurposes, purposeId, setPurposeId, ...)` call; `purposeId` is otherwise only ever set from `initial?.purposeId` on open, with no existing mechanism to prevent the user from tapping a different chip afterward.

### What changed

`GroupFundEventSheetProps` gained one new, optional prop:

```ts
/**
 * Group Loan Phase 4F correction: when set, the purpose is fixed to this id
 * and shown read-only instead of the usual chip picker — for a caller that
 * must guarantee which purpose the event lands on (the Loan screen's member
 * dues, scoped to the loan's own repayment purpose), not a preference the
 * user can override mid-submit. Every other caller omits it and keeps the
 * existing picker, unchanged.
 */
lockPurposeId?: string;
```

Two effects, both conditional on `lockPurposeId` being set:
1. The reset-on-open effect now does `setPurposeId(lockPurposeId ?? initial?.purposeId ?? …)` — `lockPurposeId` takes priority over `initial?.purposeId` (in practice the Loan screen passes the same value to both, so this is belt-and-braces, not a behavior difference for that caller).
2. The purpose section renders a single disabled `Chip` showing the purpose's name (`selected disabled`, no `onPress`) instead of `chipRow(...)` — so there is no control left on screen that could change it.

`app/(app)/group-funds/[id]/loan.tsx`'s `GroupFundEventSheet` call now also passes `lockPurposeId={loan.purposeId}` — the same value already passed as `initial.purposeId`, so the two now reinforce each other rather than one silently being overridable.

### Existing callers — confirmed unchanged

`app/(app)/group-funds/[id]/index.tsx`'s own `GroupFundEventSheet` call does **not** pass `lockPurposeId` (confirmed by re-reading the call site; no edit was made to it). Since the prop is optional and every new code path is gated behind `lockPurposeId` being truthy, that caller's behavior — the full chip picker, exactly as before — is untouched. `GroupFundBackfillSheet.tsx` doesn't use `GroupFundEventSheet` at all and wasn't touched either.

### Financial builders, rules and Supabase — untouched

This correction is UI-only: a new optional prop on one component and one call site passing it. No file under `shared/utils/groupFundWrites.ts`, `firestore.rules`, or `supabase-readmodel/` appears in this change.

### Validation results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| Related suites | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts` | **5 files, 111/111 passed** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,629/9,629 passed** (unchanged count — no new pure logic was added, only a UI prop, so no new test was needed or added) |

### Files changed (this correction only)

| File | Change |
|---|---|
| `components/groupFunds/GroupFundEventSheet.tsx` | +16/−2: new `lockPurposeId` prop, its use in the reset effect, and the locked-chip render branch |
| `app/(app)/group-funds/[id]/loan.tsx` | +1 line: `lockPurposeId={loan.purposeId}` on its existing `GroupFundEventSheet` call |
| `docs/GROUP_LOAN_PHASE_4F.md` | This section, appended |

**Stopping here, as instructed. Not proceeding to another phase. Waiting for review.**
