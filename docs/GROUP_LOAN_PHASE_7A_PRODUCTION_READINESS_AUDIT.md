# Group Loan, Phase 7A: Final Production Readiness Audit

> **Addendum (2027-01-01)**: §6's "no UI automation exists" and §1's "no human has ever manually tested the UI" are no longer true. `e2e/group-loan/*.spec.ts` (Playwright, Expo web on the emulator) now executes every GL-MT case, and the first run showed the verdict below was too kind: three P0 defects (a fund parser dropping `activeLoanId`, member dues always refused, repayment undo always refused), one P1 (closed loans unreachable) and four smaller ones had all been invisible to the unit and rules suites because none of them ever ran the display/action layer. All are fixed with tests; see `docs/GROUP_LOAN_E2E_BUGS.md`. The rest of this document is kept as written.

**Audit only.** No application code, Firestore rules, migrations, or configuration modified. `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched. No remote Firebase/Supabase access or modification. No Docker containers touched. Nothing committed or deployed, no fixes implemented, no next phase started.

**Method**: four parallel, independent re-verifications against **current source** (not against prior phase docs, which were read only as history) — end-to-end functionality + financial integrity, backend/security, Supabase read model, and UI/manual-QA — plus this document's own direct test runs. Every finding below is marked **CONFIRMED** (re-verified against current source and still true), **NEW** (not previously documented), or **RESOLVED** (previously flagged, now fixed — re-checked, not assumed).

## 1. Executive summary and final verdict

The Group Loan feature's **financial logic, security model, and rules surface are sound and unregressed** — every automated check (223 unit tests, 34/35 targeted rules tests, full rules suite) passes, and four independent re-audits of the code found no new financial-integrity or cross-user security defect. The organiser-advance retirement (Phases 5F–6F) was executed cleanly end to end, including into the read-model layer, where it turned out to require no schema change at all.

**What stands between this and production is not a code defect — it's unfinished operational work and unperformed verification:**
1. **No human has ever manually tested the Group Loan UI** in a running app, at any phase, for any workflow. Every "stop and wait for review" in this epic approved a *written report*, never an in-app walkthrough.
2. **`correct_repayment`'s only path is currently non-functional in production** — not because of anything broken, but because the one flag gating the whole trusted backend (`GROUP_LOAN_ADVANCE_OPS_ENABLED`) is still unset, and a closed-loan repayment correction has no other route (it always exceeds the ordinary rule-evaluation budget, by design).
3. **The Supabase read model's write side is live; its read side was never built** — `useGroupFundLoan.ts` still reads Firestore only, so the planned shadow-verification period before ever trusting Supabase reads for loans has never had anything to shadow.

**Verdict: Ready after specific fixes — not ready for production today.** None of the three items above is a redesign; all are bounded, already-understood, already-recommended-elsewhere pieces of finishing work (§7).

## 2. Verified implementation status by workflow

| Workflow | Status | Evidence |
|---|---|---|
| Loan creation and validation | **Working**, re-verified | `buildCreateGroupLoan` + rules (`groupFundLoanCreate`) both pass their tests; schedule/principal frozen at creation |
| Bank disbursement | **Working**, re-verified | Single-disbursement-only enforced in both builder and rules; UI button correctly hides once disbursed |
| Member-wise dues and contributions | **Working**, re-verified | `groupLoanMemberDues`, `GroupFundLoanDuesSection.tsx`, purpose correctly locked when collecting from the loan screen |
| Actual bank repayments, principal/interest split | **Working**, re-verified | `buildLoanRepayment` has zero remaining advance-aware code (grep-confirmed); validates split and real held balance |
| Repayment reversal and correction | **Working for reversal; correction blocked by the flag (see §1.2)** | Builder/rules logic correct; `correct_repayment`'s only path is gated off in production today |
| Member allocation changes, effective dates | **Working**, re-verified | Equal-split only; `effectivePeriod` boundary logic correctly checked, no off-by-one found |
| Loan closure and reopening | **Working**, re-verified | Confirmation dialogs, mandatory reopen reason, append-only `reopenHistory` all intact |
| Historical data compatibility | **Working**, re-verified | `repaymentUndo`/`fundingUndo`/`groupFundReversalMatches` unchanged; `reversedKind` whitelist still permits reversing a historical `advance_repayment` event after Phase 6F's whitelist narrowing |

## 3. Financial integrity findings

- **No accounting discrepancy found.** `reconcileGroupLoan`/`reconcileGroupFund` both validate cleanly across every tested scenario (87/87 passing in the three core math/accounting test files, run directly this phase).
- **Personal net worth correctly isolated.** `netWorth.ts` explicitly never takes loan principal as an input; only `groupFundHeld` (the fund's own liability) factors in. Verified in the composition code directly, not assumed.
- **[Low, CONFIRMED but materially downgraded]** `totalGroupLoanAdvancesOwed` is still never wired into `useUnifiedNetWorth.ts` (Phase 5E's original High finding). Since the advance mechanic is now fully retired (Phase 6A–6F closed new-event creation entirely), this gap can only ever matter for a loan that already had an organiser advance from *before* the retirement — a fixed, non-growing, believed-empty-in-production set. **Recommend re-classifying this from "must fix" to "accept, document, revisit only if a pre-retirement advance is ever confirmed to exist in production."**
- **[Low, CONFIRMED]** `compareScheduleToActual` (projected-vs-actual repayment variance) still has zero UI caller — a missed integrity *signal*, not a correctness defect (the two figures are shown separately and never conflated).
- **Idempotency/concurrency confirmed intact.** Ordinary writes use caller-minted, reused event IDs through the outbox; the trusted backend uses `txn.create()` + `isAlreadyExistsError` for retry safety; `expectedLoanVersion` staleness is checked before any mode-specific logic. No regression from the advance retirement.

## 4. Security and backend findings

- **[Medium, NEW — sharper scope than previously documented]** `GROUP_LOAN_ADVANCE_OPS_ENABLED` is a single, all-or-nothing gate in `netlify/functions/group-loan-advance-ops.ts` covering **both** surviving trusted-backend modes, not just the retired one. **Concrete impact: `correct_repayment` — a legitimate, still-needed, advance-unrelated capability — is currently unreachable in production**, since it has no alternative path (closed-loan corrections always exceed the ordinary rule-evaluation budget by design, unchanged since Phase 3A.3) and the only route that could serve it returns 503. This was always true as a side effect of Phase 3B.1's original "ships disabled pending Supabase approval" design, but no prior phase doc stated the scope this precisely (i.e., that it blocks corrections just as much as the thing it was named for). Production sign-off should weigh this explicitly, not assume the flag is scoped to advances only.
- **No other security gap found.** Firestore rules ownership/version/immutability checks, the trusted backend's auth (ID-token verification, duress-uid rejection, path-derived cross-user isolation), and error handling (typed responses, no raw crash, offline guarded before any network call) were all independently re-verified against current source and found intact.
- **Phase 6F's rule-hardening change is confirmed stable**: `groupFundEventKinds()` correctly excludes new `advance_repayment` creation while the separate `reversedKind` whitelist still permits reversing a historical one — no drift since that phase's own report.
- **Targeted rules test run this phase**: `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts firestore/groupFundLoans.rules.test.ts"` → **34 passed, 1 skipped (35 total), exit 0.**

## 5. Supabase readiness

- **Write side: fully built and consistent.** The `group_fund_loans` TableSpec, migration (schema, owner-only RLS, index), server-push wiring (both surviving trusted-backend modes call `pushReadModel` after commit), client-outbox allowlist, purge, and count-parity coverage were all independently re-checked against current source — no drift found.
- **The organiser-advance retirement required zero read-model schema changes** — advance-related fields (`advanced`, `advanceRepaid`, `advanceAmount`) were never promoted to typed Supabase columns; they live opaquely inside the existing `doc` JSONB blob, so nothing needed cleanup at the schema level.
- **[Low, NEW]** The migration file's own header comment (`supabase-readmodel/supabase/migrations/20261223000000_readmodel_group_fund_loans.sql:16-17`) still lists `repay_with_advance` as one of the trusted backend's three operations — stale since Phase 6B removed it. SQL-comment-only, zero functional effect; a one-line cleanup item.
- **Read side: not built.** `useGroupFundLoan.ts` has no `useReadModelSource` switch and reads Firestore only, by its own explicit comment (confirms Phase 5E, unchanged).
- **Pre-remote-apply checklist:**

| Item | Status |
|---|---|
| Migration written, additive/re-runnable | Done |
| TableSpec/type consistency | Done, no drift |
| RLS owner-only SELECT | Done |
| Server + client dual-write allowlists | Done |
| Purge coverage | Done |
| Count-parity / data-quality view coverage | Done |
| Local zero-mismatch verification (Phase 3B.3/3B.4) | Done — **local only** |
| Stale `repay_with_advance` comment | **Not done** (new, this phase) |
| **Applied to remote/production Supabase** | **Not evidenced anywhere in the repo** |
| 14-day shadow/dry-run against remote | **Not started — nothing to shadow, since no read path exists yet** |

## 6. Outstanding manual QA checklist

**No manual QA has ever been performed for any Group Loan UI workflow**, at any phase — confirmed by reviewing every phase doc's own QA section plus this project's full user-message history: every approval in this epic was of a written report, never an in-app confirmation. The following has never been clicked through on a device or Expo-web session:

1. Create a loan from the fund screen; confirm the schedule/allocation preview matches what's submitted.
2. Disburse once; confirm "Disbursed so far"/"Remaining to disburse" update and the button disappears.
3. Collect a member's due via the contribution sheet (purpose locked); confirm it can't be mis-assigned.
4. Record a bank repayment; confirm the principal+interest and held-balance validation.
5. Tap a repayment → "Undo"; confirm it's hidden once the loan is closed.
6. Tap "Correct details" and confirm the live 503 message reads sensibly (expected to fail today per §4 — confirm the *message*, not the outcome).
7. Propose and approve an allocation change; confirm it shows under "Scheduled for later" until its effective month.
8. Close a fully-repaid loan; confirm purposes archive; reopen with a mandatory reason.
9. Confirm back-navigation from the loan screen in every state above.

**Automated-vs-manual distinction**: every rules path (34/35 tests) and every pure financial calculation (223 unit tests) is covered by passing automated tests. **None of the above click-paths has automated UI test coverage at all** (this repo has no UI-automation harness for hooks/screens per its own stated convention) — the checklist above is the only verification that has ever existed for it, and it has never been run.

## 7. Prioritized blockers and recommendations

1. **[High] Perform the manual QA checklist in §6** before any release that surfaces the Group Loan screens to real users. This is the single largest gap between "the code is correct" and "the feature is production-ready" — nothing here requires a code change, only verification.
2. **[High] Decide on `GROUP_LOAN_ADVANCE_OPS_ENABLED`'s scope.** Either (a) enable it (after whatever the original Phase 3B.3 Supabase-approval gate required is confirmed satisfied — re-verify that condition explicitly, don't assume it's still accurate), restoring `correct_repayment`, or (b) explicitly accept that repayment corrections are unavailable in production for now and communicate that constraint, rather than leaving it as an undocumented side effect of a flag named for something else.
3. **[Medium] Re-classify, don't re-fix, the net-worth gap (§3)** — document the decision not to wire `totalGroupLoanAdvancesOwed` given the advance mechanic's retirement, closing the open item from Phase 5E rather than leaving it to linger as a "High" that's no longer proportionate.
4. **[Low] Fix the stale `repay_with_advance` comment** in the Supabase migration file (§5) — purely cosmetic, zero risk, whenever convenient.
5. **[Low] Decide whether to ever build the Supabase read path for loans** (`useGroupFundLoan.ts`) — not urgent (Firestore remains authoritative and correct either way), but until it's built, the 14-day shadow-verification step this architecture calls for can never begin.
6. **[Low] Surface `compareScheduleToActual`'s variance in the UI** — a genuine but non-urgent integrity-visibility improvement.

## 8. Exact test commands and results

| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundMath.test.ts shared/utils/groupFundModel.test.ts shared/utils/groupFundMessages.test.ts shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanPrincipals.test.ts shared/utils/groupLoanWrites.test.ts shared/utils/groupLoanAdvanceOpsCore.test.ts shared/utils/groupLoanAdvanceGuard.test.ts shared/utils/groupLoanNetWorth.test.ts services/groupFunds/groupLoanAdvanceRemote.test.ts netlify/functions/group-loan-advance-ops.test.ts` | **223/223 passed** (run directly this phase) |
| `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts firestore/groupFundLoans.rules.test.ts"` | **34/35 passed, 1 skipped** (run twice this phase — by this report and independently by the backend-security re-audit — identical result both times) |
| `npm run test:rules` (full, 43 files) | **774/775 passed, 1 skipped, exit 0** |
| `npx tsc -p tsconfig.json --noEmit` | **Clean (exit 0)** |

**Not run this phase**: any UI/E2E/manual test (no harness exists for this, per §6); any check against a live Firebase or Supabase project (explicitly out of scope).

## 9. Recommended next implementation phase

**Phase 7B — Production Readiness Remediation**, scoped narrowly to the blockers in §7, in this order:
1. Manual QA pass against the checklist in §6 (no code change).
2. A deliberate decision (with the user) on `GROUP_LOAN_ADVANCE_OPS_ENABLED` and `correct_repayment`'s availability, with whichever follow-up that decision implies.
3. Close the small cosmetic/documentation items (§7.3, §7.4) in one low-risk batch.

No redesign, no new Group Loan feature work, and no further rules-hardening phase is recommended — the Phase 6 series already brought the rules and backend surface to a stable, well-tested state.

---

**Distinguishing verified facts from inferred risk, per this report's own instruction:**
- **Verified facts**: every pass/fail count in §8; every "no issue found" claim in §3–§5 (each backed by a direct test run or a specific file/line read this phase).
- **Inferred risks, not certainties**: the net-worth gap's "believed empty in production" status (§3) and the advance mechanic's "never reached production" status more broadly — both rest on the absence of `GROUP_LOAN_ADVANCE_OPS_ENABLED` ever being set in this repo's own config, which is strong but not a direct read of production data (explicitly out of scope for this audit).
- **Unverified assumptions carried from prior phases, re-confirmed rather than re-derived**: the full rules-budget behavior for repayment-with-advance/correction (Phase 3A.3's original measurement) was not re-measured from scratch this phase; this report relies on the still-passing DIAGNOSTIC tests as current proof rather than re-deriving the measurement.

**Stopping here per instruction — no fixes implemented, nothing committed, no next phase started.**
