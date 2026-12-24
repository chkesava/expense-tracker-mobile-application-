# Group Loan, Phase 4D: Create Loan UI

**Follows:** `GROUP_LOAN_PHASE_4A_UI_PLAN.md` (§1 "Create Loan sheet," §3 "`GroupFundLoanFormSheet.tsx`"), `GROUP_LOAN_PHASE_4B.md`, `GROUP_LOAN_PHASE_4C.md` (`createLoan`, built there, called here for the first time). **Disbursement and repayment screens are explicitly out of scope — not started.**

## What was built

### 1. `components/groupFunds/GroupFundLoanFormSheet.tsx` (new)

A form sheet, modeled directly on `GroupFundFormSheet.tsx`'s own shape (`Modal` + `SheetActions`, the same `monthStepper`/`Chip`/`Input`/`CurrencyPrefix` pieces, the same pre-submit-validate-then-toast pattern) — not a new design language, the same one every other Group Fund sheet already uses.

**Fields, matching the brief's list exactly:**
- Loan name (required — `CreateGroupLoanInput.name` is not optional; the builder uses it for the repayment purpose's own name, so this is an existing required field, not an invented one).
- Mode: **Total for the group** / **Per member** (`Chip` toggle, `GroupLoanMode`).
- Sanctioned principal — the field's label and bound state variable switch with the mode (`groupPrincipal` vs. `principalPerMember`), matching `CreateGroupLoanInput`'s own shape exactly (only one of the two is ever sent).
- Interest-bearing principal, with its own helper line explaining it's chosen explicitly, never assumed equal to the sanctioned amount (the exact invariant `shared/types/groupFundLoan.ts` itself documents).
- Annual interest rate (%) and tenure (months), side by side.
- First installment month — the same `ChevronLeft`/`ChevronRight` + `formatMonthLabel` stepper `GroupFundFormSheet.tsx` already uses (no new date-picker component).
- Participants — **not a new list**: `fund.members.filter((m) => memberOwesIn(m, firstPeriod))`, using the existing `memberOwesIn` export (`shared/utils/groupFundModel.ts`, SPENDLY-688) — the exact same eligibility rule `buildCreateGroupLoan`'s own internal `loanMemberIssues` applies. Shown as toggleable `Chip`s, defaulting to everyone currently eligible selected. **`participantCount` is never a separate input**: `CreateGroupLoanInput.memberIds` is the only thing sent, and the builder derives `participantCount = memberIds.length` itself — matching the data model exactly rather than asking for a number the backend would then have to reconcile against a list.
- Note (optional) — a small addition matching `GroupFundFormSheet`'s own "Notes" field, for parity with the rest of the app's forms (not requested explicitly, but trivial and consistent; easy to remove if unwanted).

**Deliberately left out — a scope decision, not a gap:** `CreateGroupLoanInput.savingsPerMember`/`savingsName` (the loan's optional companion thrift purpose) is not in this form. It wasn't in the brief's enumerated field list, and adding an optional secondary-purpose feature wasn't asked for; it can be added later without any data-model or backend change.

### 2. The live preview — `projectGroupLoan`, called directly, nothing recomputed

Every number shown — the monthly installment, total interest, total payment, and the full projected schedule — comes from one `useMemo` call to `projectGroupLoan` (`shared/utils/groupLoanMath.ts`, unchanged), fed the form's current draft values on every keystroke. This is the **same pure function** `buildCreateGroupLoan` itself calls at save time — not a parallel or approximate version. Its own validation (`GroupLoanIssue[]`) doubles as this form's pre-submit check: when the draft is invalid, `preview.ok` is `false` and the "Create loan" button is disabled, with no separate validation rule written anywhere in the component.

The schedule preview shows the first 6 installments plus a "+N more" line (a rendering choice for a modal sheet, not a truncation of the computed data — the full array is what `onSubmit` sends) and is explicitly labeled "Projected schedule — never evidence of an actual payment," matching requirement 6's call for a clear projected-vs-actual distinction (there is no "actual" data yet at creation time, but the label sets the expectation for every later screen that will show this same schedule next to real repayments).

### 3. Pre-submit validation, with existing messages only

- `validateFundName(name)` (existing, from `groupFundModel.ts`) for the name field.
- `participantIds.size > 0` — a UI-only precondition (the builder has no "zero participants" issue code of its own to surface, since `memberIds.length` feeding `participantCount` of `0` would otherwise fail deeper, less legibly, inside `groupLoanPrincipal`'s count validator).
- `preview.ok` — every financial/terms issue (`rate_invalid`, `tenure_invalid`, `principal_invalid`, `interest_bearing_exceeds_sanctioned`, …) comes from `projectGroupLoan`'s own `GroupLoanIssue[]`, rendered with the **existing** `groupFundIssueMessage()` (confirmed before writing any code that `GroupFundIssue` already includes every `GroupLoanIssue` and that `groupFundMessages.ts` already has a message for each one used here — no new message was added).
- `loan_active_exists`/`loan_exists` are **not** re-checked client-side beyond the entry point's own conditional render (next section) — the builder refuses them authoritatively, and duplicating that check here would be exactly the kind of UI-side financial-state validation the brief says not to add.

### 4. Entry point — `app/(app)/group-funds/[id]/index.tsx`

A new `Section title="Loan"` was added (between "By purpose" and the accounts section, matching the plan's §1 placement):
- **No active loan, fund active:** "Track a bank loan this fund repays together." + a primary **"Start a loan"** button, opening the sheet.
- **A loan is already active:** a one-line acknowledgment ("A loan is already set up for this fund.") — no button, no dashboard (Phase 4E's job, not this one's) — this is the UI-level half of requirement 8.
- **Fund archived:** "Restore this fund to start a loan." — consistent with every other archived-fund gate already on this screen (contribution/payout buttons, "More" menu items).

The sheet itself is only rendered (`{!fund.activeLoanId ? <GroupFundLoanFormSheet .../> : null}`) when there's no active loan — the **authoritative** gate is still `buildCreateGroupLoan`'s own `loan_active_exists` refusal (server/builder-side, can't be bypassed by any client state); this is a defense-in-depth UI convenience, not the real guard, exactly per requirement 8's phrasing ("prevent... when an active loan already exists" — both layers now do, neither alone is trusted).

### 5. Submission — `useGroupFundActions.createLoan`, unchanged from Phase 4C

`onSubmit={(input) => actions.createLoan(fund.id, input)}` — the hook method built in Phase 4C, not modified in any way this phase. The sheet mints the loan's id once per open (`actions.newLoanId()`, called in the sheet's own `useEffect` on `visible`) and reuses it for the whole session, matching `createLoan`'s own idempotency contract (the loan id is the idempotency key).

## Participant/allocation data sourcing — inspected, confirmed reliable

Per the brief's explicit instruction to check this rather than assume: `fund.members` is the only source used, filtered through the **already-existing** `memberOwesIn()` (SPENDLY-688), which is the same function `buildCreateGroupLoan`'s internal `loanMemberIssues` uses to validate the submitted `memberIds`. No member list, allocation, or participant count was invented, derived from an assumption, or sourced from anywhere other than this fund's own, already-loaded `GroupFund.members` array. The one UI-only judgment call: defaulting the Chip selection to "everyone currently eligible," which the organiser can freely change before submitting — a default, not a data source.

## Files changed

| File | Change |
|---|---|
| `components/groupFunds/GroupFundLoanFormSheet.tsx` | **New.** The Create Loan sheet |
| `app/(app)/group-funds/[id]/index.tsx` | +26 lines: import, `settingUpLoan` state, the new "Loan" `Section`, the sheet render — no existing line changed |
| `docs/GROUP_LOAN_PHASE_4D.md` | **New**, this document |

No other file was touched this phase. `hooks/useGroupFundActions.ts` and `app/(app)/_layout.tsx` show up in `git status` only because Phases 4C and 4B's own changes are still uncommitted from earlier in this session — their diffs are unchanged by this phase (confirmed: `createLoan`'s body in `useGroupFundActions.ts` is exactly what Phase 4C left it as).

## Validation results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0, no errors** |
| Related builder/validation/message suites | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts` | **4 files, 81/81 passed** (all unchanged this phase — confirms no regression in the pure utilities the new UI calls) |
| Full repository suite | `npx vitest run` | **693/693 files, 9,624/9,624 passed** |

No new test file was added: this repo has no screen-render or hook test harness (confirmed again, same as Phase 4C), and the new component introduces zero new pure logic of its own — every number and every validation it shows comes from an already-tested shared util (`projectGroupLoan`, `memberOwesIn`, `validateFundName`, `groupFundIssueMessage`) called directly, not re-implemented.

**One real bug was caught and fixed before any test run**, worth stating plainly: an early draft of `canSubmit` had an operator-precedence mistake (`a && b && c || d` instead of `a && b && (mode === "total" ? c : d)`), which would have silently allowed submission with the wrong principal field. Caught by re-reading the expression during implementation, not by a test (none exists for this file) — fixed before the first typecheck/test run, so it never shipped even transiently in a committed state.

## Unresolved issues / manual QA still required

1. **No manual device/Expo-web QA was performed this session** — this project's standing convention (confirmed in Phases 4B/4C) is that the user verifies UI changes themselves on a running app with demo data. Specifically worth checking:
   - The sheet opens from the new "Start a loan" button and the preview updates live as each field is filled in.
   - Selecting "Per member" vs "Total" correctly swaps which principal field is shown/used.
   - Changing the first installment month correctly drops an ineligible member from the participant selection (the `useEffect` that prunes `participantIds` against `eligibleMembers`).
   - After a successful create, the "Loan" section switches to the "already set up" state and the button disappears, with no further action possible from this screen (correct — 4E is where the loan is actually viewed/managed).
   - The archived-fund gate ("Restore this fund to start a loan") renders correctly and blocks the button.
2. **The entry point shows only an acknowledgment line once a loan exists** — by design (disbursement/repayment/overview are Phase 4E onward), but it means a user who creates a loan currently has no further way to interact with it from the UI until that phase ships. This is the expected, momentary state between phases, not a defect.
3. **`disburseLoan`/`recordLoanRepayment`** (Phase 4C) still have no UI caller — unchanged from before this phase, and explicitly out of scope here too.

**Stopping here, as instructed. Waiting for review.**
