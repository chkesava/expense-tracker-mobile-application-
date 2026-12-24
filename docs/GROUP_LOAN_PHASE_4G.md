# Group Loan, Phase 4G: Actual Bank Repayments and Corrections

**Follows:** `GROUP_LOAN_PHASE_4A_UI_PLAN.md`, `GROUP_LOAN_PHASE_3B_1.md`–`3B_4.md` (the trusted backend's own architecture, which this phase finally gives a UI caller), `GROUP_LOAN_PHASE_4C.md`–`4F.md`. **No financial builder, Firestore rule, or Supabase file was touched** — confirmed by `git status`: the only files in this phase's diff are `app/(app)/group-funds/[id]/loan.tsx` (modified) and `components/groupFunds/GroupLoanRepaymentSheet.tsx` (new). `GROUP_LOAN_ADVANCE_OPS_ENABLED` is referenced nowhere in either file (confirmed by grep) — it stays unset, exactly as before.

## What was inspected first

- `shared/utils/groupLoanAdvanceOpsCore.ts`'s `planGroupLoanAdvanceOp` — read in full, specifically for its own routing rules, stated directly in its doc comment and enforced in code, not inferred:
  - `repay_with_advance` **refuses** a request with no advance (`advance_required`) — "that belongs on the existing client path."
  - `reverse_repayment` **refuses** to reverse a repayment that never had an advance (`not_an_advance_repayment`) — "`buildReversal` already works for that client-side and must keep working there unmodified."
  - `correct_repayment` is **unconditional** — every correction goes through the trusted backend, advance or not, because the Phase 3A.3 rule-budget failure for corrections isn't specific to advances.
  
  This is the exact routing table this phase's UI had to implement — not a judgment call, a restatement of what the already-approved backend already enforces.
- `hooks/useGroupLoanAdvanceActions.ts` and `hooks/useGroupFundActions.ts` — both read again to get every call signature exactly right (`recordLoanRepayment`, `repayWithAdvance`, `reverseAdvanceRepayment`, `correctRepayment`, `actions.reverse`), none modified.
- `shared/utils/groupFundWrites.ts`'s `buildLoanRepaymentCorrection` — read in full to confirm it works on **both** an active and a closed loan (only constraining the principal part when the loan is closed, not refusing closed loans outright) — this directly shaped the UI decision to keep "Correct details" available regardless of loan status, unlike "Undo."
- `shared/types/groupFund.ts`'s `GroupFundEvent` — confirmed `loanId`/`principalPart`/`interestPart`/`advanceAmount`/`correctionOf` are already part of the event's own type (Phase 2/3A), so filtering the existing history for "this loan's actual repayments" needed no new field, no new collection, and no new query.
- `shared/utils/groupLoanMath.ts`'s `validateGroupLoanRepayment` — reused directly for pre-submit validation, same pattern Phase 4D used for `projectGroupLoan`.

## What was built

### 1. `components/groupFunds/GroupLoanRepaymentSheet.tsx` (new)

One form, two modes (`"record"` / `"correct"`), styled identically to `GroupFundEventSheet`'s existing fields (`CurrencyPrefix`, `DateField`, `Chip` account picker, `Input` for text fields) — no new input primitive. Captures exactly what the brief asked: date, total amount, principal portion, interest portion, reference, and an optional note, plus (record mode only) an optional organiser-advance amount.

**Routing is decided inside the sheet, not left to the caller**, since it depends entirely on the form's own state:
```
mode === "record", no advance entered  → recordLoanRepayment   (Phase 4C, ordinary outbox)
mode === "record", advance entered     → repayWithAdvance      (trusted backend, online-only)
mode === "correct" (any repayment)     → correctRepayment      (trusted backend, unconditional)
```
No new builder call, no new financial calculation — the sheet only assembles a `LoanRepaymentInput`/correction `replacement` object and hands it to one of three **already-existing, unmodified** functions.

**Validation before submission**: `validateGroupLoanRepayment({ amount, principalPart, interestPart }, outstandingBound)` (existing, unchanged) — catches `split_mismatch` (principal + interest ≠ amount) and, for a plain repayment, `exceeds_outstanding` against `loan.totals.outstanding`. For a correction, the bound is deliberately left unconstrained (`Number.MAX_SAFE_INTEGER`) rather than replicating `buildLoanRepaymentCorrection`'s own `outstandingBefore = outstanding + original.principalPart` arithmetic client-side — the trusted backend is authoritative for that specific check regardless, and this avoids a second, hand-copied formula that could silently drift from the real one. This is stated plainly here, not hidden: the correction form's own `exceeds_outstanding` pre-check is weaker than the record form's, by design.

**Idempotency**: a `recordLoanRepayment`/`repayWithAdvance` submission mints its event id once (`newEventId()`) on first attempt and reuses it on every retry (`eventIdRef`), the same pattern every other Group Fund write in this app already uses. A correction never mints a client-side event id at all — the trusted backend derives the correction's own event id from `targetEventId` server-side (`correctionEventId`, already built in Phase 3B.1); nothing in this phase invents a second idempotency mechanism.

### 2. `app/(app)/group-funds/[id]/loan.tsx` — a new section and three new wiring points

**"Bank repayments (actual)"** — a new `Section`, placed after "Repayment progress (actual)" (Phase 4E's stored-totals summary) and before "Projected amortization schedule." It:
- Filters the fund's own already-paginated history (`useGroupFundHistory(fund.id)`, the exact same bounded read `[id]/index.tsx` already uses) to `event.loanId === loan.id && (kind === "payout" || (kind === "reversal" && reversedKind === "payout"))` — excluding `loan_disbursement`, `advance_repayment` (a different, unbuilt concern — the group repaying the *organiser*, not the bank) and `contribution` (member dues, Phase 4F's own section) kinds explicitly.
- Shows each entry with `describeGroupFundEvent` (existing, unmodified — the same row description the main fund screen's history already uses), struck through when undone, and an "advance" annotation when `event.advanceAmount` is set.
- A **"Record a bank repayment"** button (hidden once the loan is closed — `buildLoanRepayment`'s own `activeLoanIssues` would refuse it anyway; this is a UX convenience, not the real gate) opens the sheet in `"record"` mode.
- Tapping a repayment opens an action menu — **"Undo"** and **"Correct details"** — gated by the same `canReverseGroupFundEvent` (existing, unmodified) the main fund screen already uses, plus the same `fund.status === "archived"` check.
  - **Undo** routes to `advanceActions.reverseAdvanceRepayment` when `event.advanceAmount > 0`, or to the plain `actions.reverse` (completely unmodified — the exact same call `[id]/index.tsx`'s own `onEventPress` already makes for every other fund event) otherwise.
  - **Correct details** always opens the sheet in `"correct"` mode, pre-filled from the target event, and always submits through `correctRepayment` — regardless of advance, and regardless of whether the loan is open or closed (confirmed against `buildLoanRepaymentCorrection`'s own precondition, above).

Both trusted-backend calls (`reverseAdvanceRepayment`, `correctRepayment`, and the sheet's own `repayWithAdvance`) pass `loan.version` as `expectedLoanVersion` — the optimistic-concurrency check Phase 3B.1 already built, now actually used by a caller for the first time.

## Accounting behavior — the specific restrictions, and how each is satisfied

| Restriction | How it's satisfied |
|---|---|
| Never treat member contributions as bank repayments | The new "Bank repayments" section's filter (`kind === "payout"`, `loanId` set) structurally excludes every `contribution`-kind event — a member's due and a bank repayment are different event kinds from the data model's own invariant, not a label this UI applies. |
| Never automatically record a bank repayment from the projected schedule | The repayment sheet has no code path that reads `loan.schedule` at all — every field is a blank input the organiser fills from the bank's own statement, confirmed by inspection (no default value is derived from any schedule row). |
| Never modify historical schedule rows | No code in this phase writes to `loan.schedule` — correction and reversal both only ever touch `GroupFundEvent`s and `loan.totals` (via the existing builders' own plans), never the frozen array. |
| No cron jobs or automatic repayment assumptions | Nothing in this phase is scheduled or triggered by anything other than an explicit button press. |
| Firestore stays authoritative, Supabase stays the read model | Every write in this phase goes through either `commitGroupFundWrite`/the outbox (Phase 4C's `recordLoanRepayment`) or the trusted backend's own Firestore transaction (`repayWithAdvance`/`reverseAdvanceRepayment`/`correctRepayment`, Phase 3B.1) — both unchanged; neither was touched here, and nothing in this phase writes to Supabase directly. |
| `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched, nothing deployed | Confirmed by grep: the string doesn't appear anywhere in this phase's two files. No `firebase deploy`, no Netlify deploy, no Supabase migration was run. |
| Firestore security rules not weakened | `firestore.rules` does not appear in this phase's `git status` at all. |
| Existing Group Fund behavior preserved | `actions.reverse`, `GroupFundEventSheet`, `describeGroupFundEvent`, `canReverseGroupFundEvent`, `useGroupFundHistory` are all called exactly as they already were elsewhere — zero lines changed in any of them this phase. |

## Tests and results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| Group Loan + Group Fund + trusted-backend suites (all unchanged this phase — confirms no regression) | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts shared/utils/groupLoanAdvanceOpsCore.test.ts shared/utils/groupLoanAdvanceGuard.test.ts services/groupFunds/groupLoanAdvanceRemote.test.ts netlify/functions/group-loan-advance-ops.test.ts` | **9 files, 153/153 passed** |
| Full repository suite (first run) | `npx vitest run` | 692/693 files passed; one unrelated file (`scripts/retiredSummaries.test.ts`, a static-scan guard with nothing to do with Group Loans) failed |
| `scripts/retiredSummaries.test.ts` in isolation | `npx vitest run scripts/retiredSummaries.test.ts` | **passed, 1/1** — confirming the earlier failure was transient full-suite-run flakiness (the same class already seen twice earlier this session with a different, also-unrelated file), not a regression from this phase |
| Full repository suite (clean rerun) | `npx vitest run` | **693/693 files, 9,629/9,629 passed** |

**No new test file was added.** Every function this phase calls — `recordLoanRepayment`, `repayWithAdvance`, `reverseAdvanceRepayment`, `correctRepayment`, `actions.reverse`, `validateGroupLoanRepayment`, `describeGroupFundEvent`, `canReverseGroupFundEvent` — already has its own test coverage from earlier phases, unchanged here; this phase's own new code (the sheet and the screen wiring) is UI-only, and this repo has no screen/component render-test harness (the same standing convention noted in every prior UI phase).

**Specifically requested checks, and where each is actually covered:**
- Repayment calculation (principal + interest = amount) — `validateGroupLoanRepayment`'s own existing tests (`shared/utils/groupLoanMath.test.ts`, unchanged).
- Partial principal repayment, interest-only repayment — both are ordinary `LoanRepaymentInput` shapes `buildLoanRepayment` already accepts and already tests (`"Partial, interest-only, off-schedule and several-per-month repayments are all allowed"` — the function's own doc comment, confirmed unchanged); this phase's form imposes no additional constraint beyond the split-sum check.
- Reversal — `buildReversal`'s existing coverage (unmodified) for a plain repayment; `planGroupLoanAdvanceOp`'s existing `reverse_repayment` tests (unmodified) for an advance-carrying one.
- Correction — `buildLoanRepaymentCorrection`'s and `planGroupLoanAdvanceOp`'s existing `correct_repayment` tests (unmodified).
- Retry/idempotency — the existing event-id-reuse tests for `recordLoanRepayment`'s underlying builder and `group-loan-advance-ops.test.ts`'s own "a retry after a successful commit returns the current state instead of applying twice" (unmodified, still passing).
- Organiser advance handling — `groupLoanAdvanceOpsCore.test.ts`'s existing `repay_with_advance`/`reverse_repayment` coverage (unmodified).

## Security and architecture considerations

- No genuine requirement for a Firestore rule, Supabase, or remote-settings change arose during this phase. Nothing of the kind was attempted, so the brief's "stop and report before modifying it" clause did not come up.
- The one architectural judgment call made without a pre-existing precedent to copy: the correction form's pre-submit `exceeds_outstanding` check uses an unconstrained bound rather than replicating the correction's own `outstandingBefore` arithmetic (see §1 "Validation before submission," above). This is a client-side UX weakening only — the trusted backend's own validation is untouched and remains the authoritative gate; a correction that would actually exceed the real bound is still refused server-side, just with a less specific client-side message beforehand. Flagged here explicitly rather than silently accepted.
- `expectedLoanVersion` is now passed on every trusted-backend call from this screen, closing the loop on a mechanism that existed since Phase 3B.1 but had no caller until now.

## Manual QA still required

Per this project's standing convention (no automated screen-rendering harness; the user verifies UI changes on a running app with demo data):
1. Record a plain repayment, then one with an organiser advance — confirm the amount/principal/interest validation message appears correctly when the numbers don't add up, and that a 503 ("This isn't available yet…") is the expected result for any advance/correction/reversal call while `GROUP_LOAN_ADVANCE_OPS_ENABLED` stays unset, exactly as Phase 3B.2's own report already noted.
2. Undo a plain repayment from this new screen and confirm it behaves identically to undoing it from the main fund screen's own history (same builder, same event).
3. Confirm the "Record a bank repayment" button disappears once the loan's `status` is `"closed"`, and that "Correct details" remains available on a closed loan's past repayments.
4. Confirm an older bank repayment, beyond the history's default page, surfaces correctly via "Show older entries" (this reuses the fund's general history pagination — see the note below on a known limitation).

## Unresolved issues / known limitations

1. **The repayment list is a client-side filter of the fund's general, paginated history** — not a dedicated loan-repayment query. A loan with few repayments but a fund with heavy unrelated activity (many contributions on other purposes) may need several "Show older entries" presses before an older repayment surfaces, since the underlying page is shared with every other kind of event. This matches the existing pagination convention exactly (the same bounded read the main fund screen already relies on) rather than adding a new, loan-scoped query — flagged as a real, known trade-off, not hidden.
2. **The correction form's `exceeds_outstanding` pre-check is intentionally weaker than the record form's** (§"Security and architecture considerations," above) — the authoritative check still runs server-side regardless.
3. **Disbursement still has no UI form** — unchanged from every prior phase, still explicitly out of scope (not requested in this phase's brief either).
4. **No live end-to-end run against a deployed trusted-backend function was performed** — all three trusted-backend calls (`repayWithAdvance`, `reverseAdvanceRepayment`, `correctRepayment`) are wired correctly by inspection and type-checking, but — as with every prior phase touching this code path — no manual device/Expo-web session was run this session.

---

## Correction (post-review): repayment-history pagination feedback + stronger correction validation

Two focused improvements, both to the UI layer only. **No financial builder, Firestore rule, or Supabase file was touched** — confirmed by `git status`: only `app/(app)/group-funds/[id]/loan.tsx` (modified) and `components/groupFunds/GroupLoanRepaymentSheet.tsx` (modified) appear in this correction's diff. No genuine requirement for a rule/builder/remote change arose, so nothing of the kind was attempted.

### 1. Repayment-history pagination feedback

**The gap:** the "Bank repayments (actual)" list is a client-side filter of the fund's own general, bounded history page (unchanged architecture — confirmed again this correction, no new Firestore query was added). Because other kinds of events share that same page, `history.hasMore` answers "is there more *history*?", not "are there more *repayments*?" — the previous version's plain "Show older entries" button and bare empty state didn't make that distinction, so a loan with few repayments inside a fund with heavy unrelated activity could look fully checked when it wasn't.

**The fix**, entirely in `app/(app)/group-funds/[id]/loan.tsx`:
- When repayments are showing: a new caption states explicitly how many repayments were found *within how many loaded history entries*, and whether more history remains (`"N repayments found in the M history entries loaded so far — older entries exist and may include more."`) or whether the fund's full history has been checked (`"N repayments — this fund's full history has been checked, nothing older remains."`).
- When **no** repayments are showing: previously always "No bank repayments recorded yet." — now split in two: that message only when `history.hasMore` is `false` (genuinely nothing exists, anywhere); otherwise "None in the N history entries checked so far — an earlier repayment may not be loaded yet." with its own "Check for older entries" button (the previous version's empty-state branch had no button at all, so a user hitting it had no way to actually check further).
- The "Show older entries" button is relabeled "Check for older entries" / "Checking…" — small, but it no longer implies "there are definitely more repayments," only "there's more history to look through."

No new Firestore query, no change to `useGroupFundHistory`'s pagination mechanics (`hasMore`/`loadMore`/the bounded page size) — purely a presentation change making the existing, unchanged pagination state legible.

### 2. Correction validation — reusing existing pure logic, not duplicating it

**Re-inspected** `buildLoanRepaymentCorrection` (`shared/utils/groupFundWrites.ts`) specifically for its own validation, line by line, to confirm exactly what the client-side pre-check was missing (rather than assuming):

```ts
const outstandingBefore = roundMoney(loan.totals.outstanding + original.principalPart);
...
...validateGroupLoanRepayment({ amount: r.amount, principalPart: r.principalPart, interestPart: r.interestPart }, outstandingBefore),
...
if (issues.length === 0 && loan.status !== "active" && paise(r.principalPart) !== paise(original.principalPart)) {
  issues.push("loan_correction_invalid");
}
```

Two gaps in the prior pre-submit check, both closed:

1. **The outstanding bound was wrong.** The previous version used `Number.MAX_SAFE_INTEGER` for a correction (documented at the time as a deliberate simplification). The builder's own bound is `loan.totals.outstanding + (the original repayment's own principal)` — reversing the original adds its principal back before the replacement is checked. This is now computed exactly that way, reusing `roundMoney` (the same already-exported pure helper from `shared/utils/money.ts` the builder itself calls for this identical sum) — not a re-derived formula, one addition of two numbers already on screen (`loan.totals.outstanding`, `target.principalPart`).
2. **The closed-loan "principal can't change" gate was missing entirely.** `buildLoanRepaymentCorrection` refuses to change the principal part of a correction on a **closed** loan (`loan_correction_invalid` — changing it there would misstate a loan meant to stay fully repaid and closed). No exported pure function encapsulates this check on its own — it's one inline `if` inside the builder, not a separate utility — so there was nothing to literally reuse. Per the instruction not to duplicate a financial *formula*: this isn't one. It's a direct equality comparison of two already-known numbers (the drafted principal vs. the original repayment's own stored `principalPart`), gated on `loan.status !== "active"` — no calculation, no derivation, nothing that could drift from a future change to the amortization math. Reproducing this specific, non-formulaic gate client-side was judged safe and squarely what "catch invalid principal corrections before submission" asked for; the existing message (`groupFundIssueMessage(["loan_correction_invalid"])`, unchanged, already written for this exact code) is reused rather than new copy being invented.

The trusted backend's own check is **untouched and remains authoritative** either way — this is a client-side pre-check only, improving the error the user sees *before* a round trip, not replacing the server-side gate.

### Routing preserved, confirmed unchanged

Re-verified directly in the diff: `recordLoanRepayment` / `repayWithAdvance` / `actions.reverse` / `reverseAdvanceRepayment` / `correctRepayment` are called from exactly the same places, with exactly the same arguments, as before this correction. Only the validation **inputs** to `correctRepayment`'s call (and the pre-submit check that gates whether it's called at all) changed — not which function handles which case.

### Files changed (this correction only)

| File | Change |
|---|---|
| `app/(app)/group-funds/[id]/loan.tsx` | Pagination-feedback copy and an added "Check for older entries" button in the empty-repayments branch; no logic/routing change |
| `components/groupFunds/GroupLoanRepaymentSheet.tsx` | Correct `outstandingBound` for `mode === "correct"`; new `loan_correction_invalid` pre-check; one new import (`roundMoney`, `GroupFundIssue`) |
| `docs/GROUP_LOAN_PHASE_4G.md` | This section, appended |

### Validation results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| Related suites | `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts shared/utils/groupLoanAdvanceOpsCore.test.ts shared/utils/groupLoanAdvanceGuard.test.ts services/groupFunds/groupLoanAdvanceRemote.test.ts netlify/functions/group-loan-advance-ops.test.ts` | **9 files, 153/153 passed** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,629/9,629 passed** (clean on the first run this time — no flake) |

No new test file was added or needed — both fixes reuse already-tested pure functions (`roundMoney`, `validateGroupLoanRepayment`) with corrected inputs; neither function's own behavior changed.

**Stopping here, as instructed. Not starting another phase. Waiting for review.**
