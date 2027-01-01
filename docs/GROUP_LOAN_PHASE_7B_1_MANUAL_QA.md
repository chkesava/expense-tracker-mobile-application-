# Group Loan, Phase 7B.1: Manual QA

**Per the Phase 7A audit's own checklist** (`docs/GROUP_LOAN_PHASE_7A_PRODUCTION_READINESS_AUDIT.md` §6). No application code, Firestore rules, migrations, or configuration modified. `GROUP_LOAN_ADVANCE_OPS_ENABLED` not touched. No production data or remote Firebase/Supabase accessed. No Docker container started, stopped, or modified.

## Result: every workflow below is marked BLOCKED, not PASS

**This is not a formatting choice — it reflects an actual, hard constraint, disclosed honestly rather than worked around.** I have no tool in this environment that can interact with a running application's UI: no browser-automation tool, no device/emulator screen-tap or ADB control, nothing that can open a screen, fill a form, press a button, and observe the result. `ToolSearch` was run this phase specifically to check for one; none exists. Every tool actually available to me operates on files, source code, shell commands, and test runners — none of which constitutes *running the application and watching what happens on screen*, which is precisely what the brief defines manual QA to be ("Do not claim manual QA passed unless the workflow was actually executed in the running application. Automated tests alone do not count as manual QA").

This also matches this project's own standing convention, already on record from an earlier phase of this same epic: UI review happens with the user driving a local Expo session themselves, not the agent (`feedback_user_does_ui_review` — "after a UI story, stop; user checks on local Expo web with demo data"). Phase 7A's own audit already found that every prior "approval" in this epic was of a *written report*, never an in-app confirmation — this phase does not change that pattern, because it cannot: simulating a pass here would repeat exactly the gap Phase 7A flagged as the project's single largest one.

**What this phase does instead, honestly:**
1. Confirms the local test environment this QA would run against is actually available and correctly configured (§1).
2. Walks through every one of the 9 checklist workflows, stating precisely what would need to happen and what to watch for (§2) — a ready-to-execute script for whoever does drive the UI next, not a guess at what it would show.
3. Marks each BLOCKED, with the same reason, rather than inventing a result.

## 1. Preparation and environment readiness

- **Docker**: inspected first, per instruction. `docker ps -a` fails — Docker Desktop is not currently running on this machine. Not started, not touched, consistent with "never touch Docker containers" and the standing project memory about a prior incident involving Docker. The Group Loan feature's local test path (Firebase emulator via `firebase emulators:exec`, as already used throughout Phases 3B–7A) does not require Docker at all, so this has no bearing on readiness.
- **Local test environment identified**: this repo already has an established, safe, non-production local testing convention — **"Spendly Test" running against the local Firebase Emulator** (project memory: `project_local_test_mode`, SPENDLY-175) — the same environment every prior device-QA session in this project has used, and the one this phase would use if it could run.
- **Firebase emulator**: confirmed startable and already proven working throughout Phases 3B.3 through 7A (`firebase emulators:exec --only firestore ...`, run repeatedly this epic with clean starts/stops). Not started for this phase, since starting it alone doesn't let me interact with the app UI — there would be nothing gained by leaving it running unattended.
- **Local Supabase**: not needed for this specific QA pass — per Phase 7A §5, the Group Loan screen's reads are Firestore-only (`useGroupFundLoan.ts` has no read-model switch), so no Supabase-side behavior is exercised by any of the 9 workflows below.
- **Synthetic data only**: the existing rules-test fixtures (`firestore/groupFundLoans.rules.test.ts`) already define a safe, synthetic owner/fund/loan/member set (`u-owner`, fund `f1`, loan `L1`, members `m1`/`m2`) that mirrors what a real manual session should use — reusing these exact IDs for a manual pass would make it easy to cross-check against the automated suite's own known-good state if desired.

## 2. Workflow-by-workflow

Each entry states the scenario, the steps a human would perform, and the expected result (derived from reading the current source this epic already verified in Phase 7A — not guessed). None was executed.

### 1. Loan creation
- **Scenario**: create a new Group Loan from a fund with no active loan.
- **Steps**: open the fund → "Create loan" → enter principal/rate/tenure/first period → confirm.
- **Expected**: the frozen schedule and first (100%, both members) allocation preview match what's submitted; the fund's `activeLoanId` points at the new loan.
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED** — no UI-interaction tool available.

### 2. Bank disbursement
- **Scenario**: record the loan's one allowed disbursement.
- **Steps**: open the loan → "Record bank disbursement" → enter amount/date → confirm.
- **Expected**: "Disbursed so far"/"Remaining to disburse" update; the disburse button disappears (single-disbursement-only, Phase 4H).
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED**.

### 3. Member contributions
- **Scenario**: collect one member's due toward the loan's repayment purpose.
- **Steps**: tap a due row under "Member dues" → the contribution sheet opens with the purpose locked (Phase 4F correction) → confirm.
- **Expected**: the purpose selector is disabled/locked to the loan's own purpose, not switchable; the member's due status updates.
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED**.

### 4. Bank repayment
- **Scenario**: record an actual bank repayment with a principal/interest split.
- **Steps**: "Record a bank repayment" → enter amount/principal/interest/account → confirm.
- **Expected**: principal + interest must equal the amount (client-side validation); the repayment can't be recorded for more than the group's held balance (Phase 6A — the organiser-advance workaround no longer exists, so this should now visibly refuse rather than silently topping up).
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED**.

### 5. Repayment reversal
- **Scenario**: undo a recorded repayment; confirm it's unavailable once the loan is closed.
- **Steps**: tap a repayment row → "Undo" (while active) → confirm removed/struck-through. Separately, on a closed loan, tap a repayment row and confirm "Undo" is absent (Phase 5B).
- **Expected**: "Undo" present and working on an active loan; absent on a closed one, "Correct details" still offered either way.
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED**.

### 6. Repayment correction
- **Scenario**: attempt "Correct details" on a repayment, with `GROUP_LOAN_ADVANCE_OPS_ENABLED` left disabled, as instructed.
- **Steps**: tap a repayment → "Correct details" → change the amount → save.
- **Expected, per Phase 7A §4's own finding**: this is expected to **fail** — the trusted backend's only path for a correction currently returns 503 while the flag is unset, since there is no alternative client-side path (closed-loan corrections always exceed the Firestore rule-evaluation budget by design). The thing actually worth observing here is whether the **error message** is clear and non-crashing, not whether the correction succeeds.
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED** — and would remain blocked by design even if executed, since `GROUP_LOAN_ADVANCE_OPS_ENABLED` must stay disabled per this phase's own instructions.

### 7. Allocation changes
- **Scenario**: propose and approve a new member allocation effective a future month.
- **Steps**: "Propose allocation change" → pick members/effective month → approve.
- **Expected**: the new split appears under "Scheduled for later," not "Current," until its effective month arrives (Phase 4I, equal-split only).
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED**.

### 8. Loan closure/reopening
- **Scenario**: close a fully-repaid loan, then reopen it with a mandatory reason.
- **Steps**: once outstanding ≈ 0, "Close this loan" → confirm. Then "Reopen this loan" → attempt without a reason (expect refusal) → enter a reason → confirm.
- **Expected**: closing archives purposes and clears `activeLoanId`; reopening is refused without a non-empty reason (Phase 5B) and succeeds with one, appending to `reopenHistory`.
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED**.

### 9. Navigation
- **Scenario**: back-navigation and screen restoration across every state above.
- **Steps**: from the loan screen in each state (no loan, loading, error, active, closed), use back navigation and confirm correct return to the fund screen.
- **Expected**: no crash, no stale state, correct screen each time.
- **Actual result**: not observed.
- **PASS/FAIL/BLOCKED**: **BLOCKED**.

## 3. Verification that would accompany each workflow, once executed

Per the brief's "Testing Rules," whoever runs this QA should, after each financial operation:
- Read the written Firestore documents directly (emulator UI at `http://127.0.0.1:4000/firestore`, or the same `read<T>()` helper pattern already used in `firestore/groupFundLoans.rules.test.ts`) and confirm `reconcileGroupFund`/`reconcileGroupLoan` report zero discrepancies against the real event history — exactly what the automated suite already checks, just against data a human produced by hand instead of a test fixture.
- Check for duplicate events (same `eventId` written twice), confirm account balance changes match exactly what the operation claims, and confirm personal net worth is unaffected (per Phase 7A §3, loan principal is never an input to it).
- Confirm no historical record changed shape — re-read any pre-existing fixture/seed data before and after, byte for byte.

None of this was performed this phase, for the same reason as §2: there is no operation to verify the Firestore effects *of*, since no operation was performed.

## 4. Overall QA result

**BLOCKED, in full.** Zero of the 9 workflows were executed in a running application. This is a disclosed limitation of the current session's available tools, not a finding about the Group Loan feature's own readiness — Phase 7A's automated verification (223/223 unit tests, 774/775 full rules suite) remains the only verification evidence that exists for this feature, and that is explicitly *not* a substitute for the manual pass the brief asked for.

### Workflows not tested, and why
All 9 — no UI-interaction or device-control tool is available to this session. (See the opening section for the full reasoning and the one prior attempt — `ToolSearch` — made to find one.)

### Bugs discovered
None — no workflow was exercised, so none could be discovered. This is distinct from "no bugs exist"; it means this phase produced no new evidence either way.

### Recommended path forward
1. **The user (or another session with actual UI/device access) needs to drive this QA directly**, using the script in §2 as a ready-to-execute checklist, against the local Firebase Emulator + "Spendly Test" build already established as this project's safe local testing convention (§1).
2. If the user wants an **agent** to perform this instead of doing it themselves, that would require a different tool — a browser-automation or device-control capability this session does not have access to; worth raising with whoever configures this environment's toolset if that's the intended workflow going forward.
3. Until §2 is actually executed by a human (or a properly-tooled agent) and this document is updated with real PASS/FAIL results, Phase 7A's verdict stands unchanged: **not ready for production**, pending the manual QA it specifically called for.

**Stopping here per instruction — no fixes implemented, nothing committed, no new phase started.**
