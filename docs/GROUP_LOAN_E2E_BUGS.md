# Group Loan — End-to-end (Playwright) findings and bug register

**Branch**: `feature/group-loan-e2e` (worktree `C:\dev\expense-gl-e2e`, cut from `feature/group-loan-phase-1` @ `bb44edd0`, plus the uncommitted "fixed monthly installment" tenure mode from the main checkout applied as a patch).
**Jira**: no key was supplied for this work; the register is kept here in `docs/` per `docs/AGENT_WORKFLOW.md` §7 ("log every finding in docs/ with a full explanation and a P0–P3 rank").

This is the first time any Group Loan UI workflow has been executed in a running app (`docs/GROUP_LOAN_PHASE_7A_PRODUCTION_READINESS_AUDIT.md` §6 and `docs/GROUP_LOAN_PHASE_7B_1_MANUAL_QA.md` both recorded that no manual QA had ever been performed). The suites below automate `docs/GROUP_LOAN_MANUAL_TEST_CASES.md` GL-MT-001 … GL-MT-015 end to end.

## 1. How the suites run (never production)

- **Harness**: `e2e/` — Playwright `@playwright/test` 1.65.0 installed in its own `e2e/package.json` / `e2e/node_modules`, deliberately isolated from the app's `node_modules` (which other worktrees share through a junction). Config: `e2e/playwright.config.ts`. Helpers: `e2e/support/{app,loan,firestore}.ts`. Suites: `e2e/group-loan/0N-*.spec.ts`.
- **Target**: Expo web (`npx expo start --web --port 8082 --clear`) in local test mode (`.env.local` → `EXPO_PUBLIC_FIREBASE_EMULATOR_HOST=127.0.0.1`) against the Firebase Local Emulator Suite (`npm run emulators:local`, project `demo-spendly`), seeded with `npm run emulators:seed` (`demo@spendly.test` / `spendly-demo`). `signIn()` asserts the **TEST DATA** pill (`AppBarBrand`, SPENDLY-175) before any test runs, so a run against the real project fails at step one.
- **Firestore assertions** read the emulator's REST API with its `Bearer owner` bypass (`e2e/support/firestore.ts` refuses any non-local host). Expected money figures are computed with the same pure functions the app uses (`shared/utils/groupLoanMath.ts`: `projectGroupLoan`, `solveGroupLoanTenure`, `memberDuesFor`), never typed in by hand.
- **Run**: from `e2e/`, `npm test` (or `npx playwright test group-loan`). One worker; each spec file creates its own fund and loan through the UI, so files never share state.
- `GROUP_LOAN_ADVANCE_OPS_ENABLED` stays unset throughout, as every phase doc requires.

| Suite | Manual cases covered |
|---|---|
| `00-smoke` | sign-in, Group funds tab, fund creation |
| `01-create-loan` | GL-MT-001, GL-MT-002, form validation, fixed-installment tenure mode |
| `02-disbursement` | GL-MT-003 (partial amount, one-shot, no account movement, not income) |
| `03-member-dues` | GL-MT-004, GL-MT-005 |
| `04-repayment` | GL-MT-006, GL-MT-007, split and outstanding validation |
| `05-undo-correct` | GL-MT-008 (active), GL-MT-009 |
| `06-allocation` | GL-MT-010, GL-MT-011, minimum-month enforcement |
| `07-close-reopen` | GL-MT-012, GL-MT-008 (closed: Undo hidden), GL-MT-013 |
| `08-history-navigation` | GL-MT-014, GL-MT-015 |

## 2. Findings, ranked

| # | Rank | Area | Finding | Status |
|---|---|---|---|---|
| B1 | **P0** | `shared/utils/groupFundDocs.ts` `groupFundFromDoc` | The fund parser every screen reads through drops `activeLoanId`, so the app never sees a loan it just created: the fund screen keeps offering **Start a loan** and `/group-funds/{id}/loan` shows **No active loan**. The whole Loan screen is unreachable in the app. | **Fixed** — parser + unit test; proven by `01` GL-MT-001/002 and every later suite — §3.1 |
| B2 | P2 | `components/ui/Input.tsx` (shared) | `accessibilityLabel` passed to `Input` never reaches the DOM; on web every field is announced as `textbox "Input Field"`. Every Group Funds / Group Loan form passes one ("Loan name", "Sanctioned principal", "Amount", …) and all are lost. Screen-reader users get no field names; automation can't target fields by label either. | **Fixed** — explicit `aria-label` pass-through; full `tsc` clean, every suite green with it — §3.2 |

| B3 | **P0** | `app/(app)/group-funds/[id]/loan.tsx` + `hooks/useGroupFundActions.ts` | Collecting a member's due from the Loan screen's "Member dues" row is refused on every submit with *"Record this through the loan, as member dues."* (`loan_required`). The screen submits through `actions.addContribution`, which calls `buildContribution` without `loanId` and without the loan, and the builder (`loanDuesIssues`) rightly refuses a bare contribution on a loan's repayment purpose. There is no other way to record dues, so GL-MT-004 is impossible and the loan can never be repaid from collected money. | **Fixed** — `recordLoanDues` via `runLoan`; proven by `03` GL-MT-004/005 and the set-up of `04`–`08` — §3.3 |
| B4 | P3 | `components/ui/Chip.tsx`, `components/ui/Button.tsx` (shared) | Both pass `accessibilityState={{ selected / disabled / busy }}`. react-native-web 0.21 (this repo) no longer maps `accessibilityState` at all (`createDOMProps` only knows `aria-selected` / `accessibilitySelected`), so on web a selected chip, a busy button and a chip-style toggle expose no state to assistive tech; only the `disabled` prop still becomes `aria-disabled`. | **Open** (shared component, all three products) — §3.4 |

| B5 | **P1** | `app/(app)/group-funds/[id]/loan.tsx`, `[id]/index.tsx` | Closing a loan clears `fund.activeLoanId` (by design, so a new loan can start), but both screens only ever resolve the loan through `activeLoanId`: the Loan screen flips to **No active loan** the moment the close commits, and the fund screen goes back to **Start a loan** with no way to reach the closed loan. **Reopen this loan** (GL-MT-013), correcting a closed loan's repayment, and reading its history are unreachable. | **Fixed** — `fundLoanLinks` (unit-tested) + "Past loans" list + `?loan=` param; proven by `07` GL-MT-012/013 — §3.5 |
| B6 | **P0** | `hooks/useGroupFundActions.ts` `reverse` | Undoing a bank repayment fails every time with *"That loan isn't part of this fund."* (`loan_unknown`): `reverse` loads only the fund, but `buildReversal` must move the loan's totals back and requires `input.loan` for any event carrying `loanId`. Affects the Loan screen's **Undo** and the fund screen's history tap for any loan event (repayment, disbursement). GL-MT-008 impossible. | **Fixed** — loan-aware `reverse` via `runLoan`; proven by `05` GL-MT-008 and `08` GL-MT-014 — §3.6 |
| B7 | P2 | `app/(app)/group-funds/[id]/loan.tsx` `onRepaymentPress` | **Undo** in the "This repayment" menu ran the reversal on one tap, with no confirmation, while the identical undo from the fund screen's history asks *"Undo this payout?"* first. A destructive money action (account credited back, loan totals moved) behind a single tap in a bottom sheet. | **Fixed** — same confirmation dialog as the fund screen; proven by `05`/`08` (`undoRepayment` goes through it) — §3.7 |

| B8 | P3 | `app/(app)/group-funds/[id]/loan.tsx` "Bank repayments (actual)" caption | After one repayment is undone the caption reads *"2 repayments — this fund's full history has been checked…"*: the list's source (`repaymentEvents`) includes each reversal row on purpose (so the correction is visible), but the caption counted those rows as repayments. | **Fixed** — counts `payout` rows only; proven by `08` GL-MT-014 |

| B9 | P2 | `shared/utils/groupFundModel.rules.contract.test.ts` | `npm test` is red on the base branch: "event kinds … match" expects the rules' creation whitelist (`groupFundEventKinds()`) to equal the TS `GROUP_FUND_EVENT_KINDS`, but Phase 6F deliberately removed `advance_repayment` from the rules' creation list while keeping it in TS (historical events) and in the rules' `reversedKind` list. A permanently red guard hides any future real drift. Pre-existing (reproduced on `bb44edd0` in the main checkout), found by running `npm test` here. | Fixed: the guard now encodes the Phase 6F exception and also pins the `reversedKind` list to every non-reversal TS kind |

Nothing above is marked fixed without a passing E2E and, where one exists, unit test; §5 has every run.

## 3. Details

### 3.1 B1 — `activeLoanId` is dropped by `groupFundFromDoc` (P0)

**Found by**: `01-create-loan.spec.ts` › GL-MT-001. After **Create loan** the sheet closed, the fund's "By purpose" list gained the loan's two purposes (`SBI Loan`, `SBI Loan proceeds`), yet the "Loan" section still read *No active loan yet* / **Start a loan**. The emulator shows the write was correct:

```
groupFunds/VpcmrgKohBBp6R4Zp9hD  activeLoanId={"stringValue":"BAp8voA5XVdbhSXrOPeD"}  version=2
purposes: Loan repayment, SBI Loan proceeds[loan], SBI Loan[loan]
groupFundLoans/BAp8voA5XVdbhSXrOPeD  (12-row schedule, status active)
```

**Cause**: `groupFundFromDoc` (`shared/utils/groupFundDocs.ts:36-60`) builds the `GroupFund` field by field and never copies `activeLoanId` (`shared/types/groupFund.ts:168`). It is the only parser behind `useGroupFunds` (`hooks/useGroupFunds.ts:48`), which both `app/(app)/group-funds/[id]/index.tsx` (the **Start a loan** / **View loan** switch, line 334) and `app/(app)/group-funds/[id]/loan.tsx` (the `!fund.activeLoanId` → *No active loan* gate, line 146) read from.

**Why nothing caught it**: the write side never goes through this parser — `services/groupFunds/groupFundStore.loadGroupFund` returns the raw `snap.data()`, so every builder test (`loan_active_exists`, `loan_unknown`, …) and every rules test sees the field. Only the display path lost it, and the display path had never been run (7A §6).

**Impact**: P0 — the feature is inert for a user. Creating a loan silently succeeds and is then invisible; a second **Start a loan** is offered for a fund that already has one (the builder refuses it with `loan_active_exists` on submit, so no corrupt data, but a confusing dead end).

**Fix**: copy `activeLoanId` in `groupFundFromDoc` (string or `null` → kept; anything else → `undefined`), with a unit test in `shared/utils/groupFundDocs.test.ts`, and the `01`, `02`–`08` suites as the end-to-end proof.

### 3.2 B2 — `Input` drops `accessibilityLabel` (P2)

**Found by**: the first `00-smoke` run's accessibility snapshot — every text field in "New group fund" (and, on inspection, every Group Loan sheet) renders as `textbox "Input Field"`.

**Cause**: `components/ui/Input.tsx` spreads `...props` (including `accessibilityLabel`) onto Gluestack's `InputField`. Gluestack's creator (`@gluestack-ui/core/lib/esm/input/creator/Input.jsx:18`) reads a **`aria-label`** prop with the default `'Input Field'` and sets it on the element explicitly, which wins over the `accessibilityLabel` react-native-web would otherwise have mapped to `aria-label`. The label each form passes (`GroupFundLoanFormSheet.tsx:229` "Loan name", `GroupLoanRepaymentSheet.tsx:212` "Amount", …) is therefore discarded.

**Impact**: P2 — an accessibility defect across every product that uses the shared `Input` (Expense, Nutrition, Ganesh Seva), not a financial one. It also means the E2E suites locate inputs by the visible label text next to them (`e2e/support/app.ts` `field()`), which is more brittle than a real label.

**Fix**: `components/ui/Input.tsx` now passes the caller's `accessibilityLabel` to `InputField` as an explicit `aria-label` after the prop spread, and only when one was given (a field without a label behaves exactly as before). It is a shared component (Expense, Nutrition, Ganesh Seva all use it); the change is additive — it only affects a field that already asked for a label — and is checked by `npx tsc -p tsconfig.json --noEmit` plus the Group Loan suites, which keep the visible-label locator but now also see real names in the accessibility tree.

### 3.3 B3 — Member dues from the Loan screen are always refused (P0)

**Found by**: `03-member-dues.spec.ts` / `04`–`08` set-up (`collectDue`). After **Add contribution** the sheet stayed open; a debug run captured the toast `alert: Record this through the loan, as member dues.` and the emulator showed no `contribution` event.

**Cause**: `loan.tsx` (the `collecting` sheet's `onSubmit`) called `actions.addContribution(fund.id, eventId, {...})`. That action runs `buildContribution(ctx, fund, input)` with no `loanId` in the input and no `loan` argument. `buildContribution` → `loanDuesIssues` (`shared/utils/groupFundWrites.ts:488-508`) treats a contribution on a `repayment`-role purpose without `loanId` as a mistake and returns `loan_required` — the guard that stops the fund screen's ordinary "Add contribution" from bypassing the loan's allocation checks. The Loan screen reused the ordinary action instead of a loan-aware one; Phase 4F's doc (`docs/GROUP_LOAN_PHASE_4F.md` §"Reuse existing … builders") records that reuse as deliberate, so the builder's own contract (`ContributionInput.loanId` "must name the fund's loan (passed as `loan`)") was missed.

**Impact**: P0 — no member due can be recorded, so nothing is ever held in the repayment purpose and no bank repayment (`exceeds_held`) can follow. With B1 fixed this is the next dead end a user hits.

**Fix**: a `recordLoanDues(fundId, loanId, eventId, input)` action in `useGroupFundActions` that goes through `runLoan` (fund and loan loaded fresh from Firestore, R4.3a) and calls `buildContribution(ctx, fund, { ...input, loanId }, loan)`; the Loan screen's dues sheet now submits through it. The fund screen's ordinary **Add contribution** keeps refusing loan purposes, as designed. Proof: `03-member-dues` (GL-MT-004/005) and every later suite, which all start by collecting dues. The builder's own `loanId` path was already unit-tested (`groupLoanWrites.test.ts`); the rules accept a `contribution` carrying `loanId` (`groupFundLoans.rules.test.ts`).

### 3.4 B4 — Chip / Button selected and busy state invisible on web (P3)

**Found by**: the `03` run — `aria-selected` is `null` on a chip the UI draws as selected.

**Cause**: `Chip.tsx:115` and `Button.tsx:119` pass `accessibilityState`. `react-native-web` 0.21.2 (`node_modules/react-native-web/dist/modules/createDOMProps/index.js`) only forwards the `aria-*` props and their `accessibility*` twins (`aria-selected` / `accessibilitySelected`, `aria-busy` / `accessibilityBusy`, …); `accessibilityState` is not in that list, so it is silently dropped. Native (RN 0.86) still honours it.

**Impact**: P3 — web-only, assistive-technology only; every product shares these two components. It also covers the Money hub's section tabs (`LedgerSectionTabs` renders each tab as a `Chip` with `accessibilityRole="tab"`), where `aria-selected` is exactly what a `tab` role is supposed to carry. The E2E harness reads the rendered label weight instead (`isChipSelected`).

**Fix (not applied here)**: pass `aria-selected={selected}` / `aria-busy={loading}` alongside `accessibilityState` in the two shared components; harmless on native, checked across all three apps. Out of the Group Loan scope; recorded so it isn't lost.

### 3.5 B5 — A closed loan is unreachable (P1)

**Found by**: `07-close-reopen.spec.ts` › GL-MT-012. After **Close loan** was confirmed the emulator had `status: "closed"`, `closedAtMs` set and `activeLoanId: null` (all correct), but the screen showed the *No active loan* empty state (screenshot in `test-results/`), and the fund screen offered **Start a loan** only.

**Cause**: `loan.tsx:104` derived `loanId` from `fund.activeLoanId` alone and gated on it (`if (!fund.activeLoanId)` → empty state); `index.tsx:334` rendered **View loan** only for `activeLoanId`. Nothing in the UI referenced a loan by its own id, even though `buildCloseGroupLoan` deliberately clears the pointer (`groupFundWrites.ts:1778-1800`) and `buildReopenGroupLoan` expects the reopened loan to be found again.

**Impact**: P1 — no data loss, but GL-MT-013 (reopen) and a closed loan's corrections/history are unreachable once closed; the feature's own reopen path was dead on arrival.

**Fix**: the fund already knows its loans — every loan's purposes keep `loanId` (closing only archives them). `fundLoanLinks(fund)` (`shared/utils/groupFundModel.ts`, unit-tested) lists them from the purposes with no extra read; the fund screen shows a **Past loans** list linking to `/group-funds/{id}/loan?loan={loanId}`; the Loan screen takes that `loan` param (falls back to `activeLoanId`, then to the loan it was opened on, so the close doesn't flip the screen) and refuses a loan whose `fundId` isn't this fund. No new route, schema, rule or read model: the existing `groupFundLoans/{id}` listener is reused.

### 3.6 B6 — Undoing a loan repayment always fails (P0)

**Found by**: `05-undo-correct.spec.ts` › GL-MT-008 and `08`. A debug run captured the toast `That loan isn't part of this fund.` after **Undo**; totals and events were unchanged.

**Cause**: `useGroupFundActions.reverse` ran through `run` (fund only) and called `buildReversal(ctx, fund, { target, knownEvents, date, note })` without `loan`. `buildReversal` (`groupFundWrites.ts:1084`) requires the loan for a target with `loanId` (to apply `repaymentUndo`/`fundingUndo`) and returns `loan_unknown` otherwise. The Loan screen's **Undo** and the fund screen's history tap both use this action.

**Impact**: P0 — no loan repayment (or disbursement) can ever be undone in the app; the only correction path would be the gated trusted backend.

**Fix**: `reverse` now goes through `runLoan` when `target.loanId` is set, passing the freshly loaded loan to `buildReversal`; plain events are unchanged. Proof: `05` (GL-MT-008) and `08` (GL-MT-014), which assert the reversal event, restored totals and the restored account balance.

### 3.7 B7 — Undo on the Loan screen had no confirmation (P2)

**Found by**: `05` — the harness expected the same *Undo this payout?* dialog the fund screen shows (`index.tsx:228-237`); the Loan screen's menu item called `actions.reverse` directly.

**Fix**: `onRepaymentPress` now shows the same confirmation (title, **Keep it** / **Undo**) before reversing, with one extra sentence saying the loan's repaid principal and interest move back too.

## 4. Observations that are not defects

- **GL-MT-013 blank reason**: `docs/GROUP_LOAN_MANUAL_TEST_CASES.md` expects a toast *"Give a reason for reopening this loan."* for a blank reason. In the running app the **Review and reopen** button is disabled until a non-blank reason is typed (`GroupLoanReopenSheet.tsx:41`), so the toast path is unreachable from the UI. The behaviour is correct (stricter than the guide); the guide's expected text should be updated.
- **Launch flow for a fresh browser**: onboarding carousel → *Choose your app* (`app/welcome.tsx`) → login → app. The manual guide's "sign in" step skips the chooser; `e2e/support/app.ts` `signIn()` handles all three screens.

## 5. Run log

| When | Command | Result |
|---|---|---|
| 2027-01-01 | `npx playwright test group-loan/00-smoke.spec.ts` | 1 passed (after fixing the sign-in route order in the harness) |
| 2027-01-01 | `npx playwright test group-loan/01-create-loan.spec.ts` | 2 passed, **GL-MT-001 failed** (B1), 2 not run |
| 2027-01-01 | full `npx playwright test group-loan` on untouched code (baseline) | `00` 1/1 passed; `01` 2 passed + GL-MT-001 **failed** (B1), 2 skipped; `02` and `03` failed at set-up (B1: the Loan screen shows *No active loan*). The run was stopped by the host at `03` (system low on memory); `04`–`08` were not reached. They are blocked by B1 in exactly the same way, so the baseline is complete for what it needs to show. |
| 2027-01-01 | `npx vitest run shared/utils/groupFundDocs.test.ts` after the B1 fix | 8/8 passed (new: "keeps activeLoanId, set or cleared") |
| 2027-01-01 | `npm run typecheck:shared` after the B1 fix | clean |
| 2027-01-01 | `01-create-loan` after the B1 + B2 fixes | 5/5 passed |
| 2027-01-01 | `02`–`08` after B1/B2 | `02` 3/3 passed; `03` failed (B3); `04`–`08` failed at set-up (B3) |
| 2027-01-01 | `03` after B3 | 3/3 passed |
| 2027-01-01 | `04`–`08` after B3 | `04` 4/4 passed; `05` failed (B6), `06` failed (harness: sheet opens on the earliest allowed month), `07` failed (B5), `08` failed (B6) |
| 2027-01-01 | `05`–`08` after B5/B6/B7 | `05` 3/3, `06` 4/4, `07` 5/5 passed; `08` GL-MT-014 failed (B8) |
| 2027-01-01 | `08` after B8 | 6/6 passed (after reading tab state by weight, B4) |
| 2027-01-01 | full `npx playwright test group-loan`, first complete run | 31 passed, 1 failed (`05` GL-MT-008: harness read Firestore before the outbox landed the reversal), 2 skipped behind it |
| 2027-01-01 | full run again, after `undoRepayment` waits for the "Undone" row and new-document reads poll (`awaitEvent`/`awaitLoan`) | 31 passed, 1 failed (`01` GL-MT-001: the same read-after-write race on `activeLoanId`), 2 skipped behind it. **GL-MT-009 observed message** with the backend gated off, in local test mode: *"Can't reach the server right now. Check your connection and try again."* — the sheet stayed open, **Save correction** re-enabled, no Firestore change. (`lib/networkGuard.ts` blocks the Netlify call before any 503 is seen; the 503 wording from `groupLoanAdvanceRemote.ts` is what production would show.) |
| 2027-01-01 | `01` after GL-MT-001 also polls for `activeLoanId` | 5/5 passed. Across the two complete runs every one of the 34 tests has passed at least once against the fixed code; the only two failures were harness read-after-write races, both removed. |
| 2027-01-01 | `npx tsc -p tsconfig.json --noEmit` (full, includes `e2e/`) | clean (exit 0) |
| 2027-01-01 | `npm test` (full vitest, 693 files) | 9631 passed; 2 failed: `groupFundModel.rules.contract.test.ts` (B9, pre-existing, now fixed: 6/6) and `scripts/retiredSummaries.test.ts`, a repo scan that hit its 10 s timeout while Playwright and `tsc` ran concurrently — 735 ms and green on its own |
| 2027-01-01 | Group Funds / Group Loan unit set (`groupFundDocs`, `groupFundModel`, `groupLoanMath`, `groupFundWrites`, `groupLoanWrites`, `groupLoanAccounting`, `groupFundMessages`) | 7 files, 155 tests passed |
| 2027-01-01 | Firestore rules suite, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --config vitest.rules.config.ts` (against the running emulator) | 43 files, 774 passed, 1 skipped, exit 0 |
