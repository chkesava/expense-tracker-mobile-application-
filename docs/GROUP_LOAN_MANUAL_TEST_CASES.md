# Group Loan — Manual Test Cases

**Purpose**: a complete, click-by-click manual QA script for the Group Loan feature, to be executed by a human against the local Firebase Emulator — per the gap `docs/GROUP_LOAN_PHASE_7A_PRODUCTION_READINESS_AUDIT.md` and `docs/GROUP_LOAN_PHASE_7B_1_MANUAL_QA.md` both identified: this has never actually been run.

**Every screen name, button label, field label, and route in this document was read directly from the current source** (`app/(app)/group-funds/...`, `components/groupFunds/*.tsx`, `shared/config/navigation.ts`) at the time of writing, not invented or guessed. Anywhere the exact on-screen appearance can't be fully confirmed from source alone (e.g. precise colors, exact pixel layout, toast position) is explicitly marked **"requires visual confirmation."**

This document does not execute anything. You run it yourself.

> **Automated since 2027-01-01**: every case below is also driven end to end by Playwright (`e2e/group-loan/*.spec.ts`, see `e2e/README.md`) against Expo web on the emulator. The first run found eight defects — including three that made GL-MT-001/004/008 impossible in the app — all logged and fixed in `docs/GROUP_LOAN_E2E_BUGS.md`. Where the running app differs from the text below, the app is right and the note says so:
> - **GL-MT-008** — the "This repayment" menu's **Undo** now asks *"Undo this payout?"* (Keep it / Undo) before reversing; it used to act on one tap (B7).
> - **GL-MT-012/013** — after closing, the fund screen shows **Start a loan** again *and* a **Past loans** list; tap the closed loan there (route `/group-funds/{id}/loan?loan={loanId}`) to reach **Reopen this loan**. Before the fix the closed loan was unreachable (B5).
> - **GL-MT-013** — a blank reason does not produce a toast: **Review and reopen** stays disabled until a non-blank reason is typed.
> - **Launch** — a fresh browser goes onboarding → *Choose your app* (Expense Tracker) → login; the TEST DATA pill appears once inside the app.
> - **GL-MT-009** — the observed message with the backend gated off is recorded in the E2E register's run log.

---

## 1. Test environment setup

1. **Firebase CLI** must be installed (`npm i -g firebase-tools`) and you need Node already set up for this repo (it is, if you've run `npm install` here before).
2. **Start the Firebase emulators** (Auth on `9099`, Firestore on `8080`, Storage on `9199` — ports fixed in `firebase.json`):
   ```sh
   npm run emulators:local
   ```
   Leave this running in its own terminal. Data persists in `.emulator-data/` between restarts (stop with Ctrl+C when done).
3. **Seed the baseline demo account** (one-time, or any time you want to reset it):
   ```sh
   npm run emulators:seed
   ```
   This creates the demo sign-in (`demo@spendly.test` / `spendly-demo`) with ordinary ledger data (accounts, expenses, etc.). It does **not** pre-create any Group Fund or Group Loan — you create those yourself in Test Case GL-MT-001, which is the point of this QA pass.
4. **Run the app against the emulator** — the lightest path for UI testing is **Expo web**, already configured in this repo's checked-in `.env.local` (`EXPO_PUBLIC_FIREBASE_EMULATOR_HOST=127.0.0.1`):
   ```sh
   npm run web
   ```
   This opens the app in your browser, already pointed at the local emulator, never production. (An Android device build is also documented in `docs/LOCAL_TEST_MODE.md` if you prefer that path, but it takes ~8 minutes to build and isn't necessary for this QA pass.)
5. **Sign in** with the demo account: `demo@spendly.test` / `spendly-demo`.
6. **Confirm you are in test mode** before doing anything financial: the app shows a yellow **TEST DATA** pill next to the logo (per `components/layout/AppBarBrand.tsx`) whenever `EXPO_PUBLIC_FIREBASE_EMULATOR_HOST` is set. If you don't see it, stop — you may be pointed at production.

**Strict rule for this entire pass**: never sign in with a real account, never point the app at production Firebase, never set `GROUP_LOAN_ADVANCE_OPS_ENABLED`.

## 2. Test data preparation

You don't need to pre-seed anything beyond the baseline (`emulators:seed`) — the test cases below create a fund, members, and a loan from scratch, which also happens to exercise "create" flows, not just "use existing data" flows.

**Suggested realistic values**, used consistently through every test case below so the numbers cross-check against each other:

| Item | Value |
|---|---|
| Fund name | `Dokra QA` |
| Purpose | the one you name when creating the fund, e.g. `Loan repayment` |
| Members | `Ravi`, `Sita` (add these as fund members when creating the fund — the fund-creation sheet isn't covered step-by-step here since it's unrelated to Group Loan itself, but you'll need at least 2 members before GL-MT-001) |
| Loan name | `SBI Loan` |
| Sanctioned principal | ₹1,20,000 |
| Interest-bearing principal | ₹1,00,000 |
| Annual interest rate | `12` (%) |
| Tenure | `12` (months) |
| First installment month | current month (default) |
| Bank account (for disbursement/repayment "Paid from") | your existing bank account from the seeded demo data, e.g. `HDFC` |

## 3. Detailed navigation instructions

- **Open the application**: after `npm run web`, your browser opens to the app automatically (or go to the printed `localhost` URL).
- **Home screen**: the app lands directly on the **Ledger** screen (`app/(app)/index.tsx` redirects `/` to `/ledger` — Ledger is the app's home screen, not a separate tab you need to find).
- **Reach Group Funds**: on the Ledger screen, among its horizontal section tabs, tap **"Group funds"** (exact label from `shared/config/navigation.ts`).
- **Reach a specific fund**: tap the fund's card in the "Group funds" list (shows the fund name, member count, purposes, and "Held" amount).
- **Reach the Loan screen** (once a loan exists): on the fund's own screen, under the **"Loan"** section, tap **"View loan"**.
- **Return to the previous screen**: every screen's header has a back control in the top-left (accessibility label `"Go back"`, a left chevron icon — **visual appearance requires confirmation**, but it is always present via `PageHeader`'s `onBack`). From the Loan screen this returns to the fund screen; from the fund screen it returns to the Ledger "Group funds" tab.

---

## 4. Manual test cases

### GL-MT-001 — Create a Group Loan

- **Preconditions**: signed in to Spendly Test (emulator); a Group Fund named `Dokra QA` already exists with at least 2 active members (`Ravi`, `Sita`) and no active loan yet.
- **Navigation path**: Ledger → "Group funds" tab → tap `Dokra QA` → on the fund screen, under the **"Loan"** section (subtitle "No active loan yet"), tap **"Start a loan"**.
- **Exact steps**:
  1. The **"Set up a loan"** sheet opens.
  2. **Loan name \*** → enter `SBI Loan`.
  3. **How is the principal set?** → leave on **"Total for the group"** (the default chip).
  4. **Sanctioned principal (group) \*** → enter `120000`.
  5. **Interest-bearing principal \*** → enter `100000`.
  6. **Annual interest rate (%) \*** → enter `12`.
  7. **Tenure (months) \*** → enter `12`.
  8. **First installment month** → leave on the current month (use the ‹ › steppers only if you want a different month).
  9. **Participants \*** → confirm both `Ravi` and `Sita` chips are selected (selected by default).
  10. **Note (optional)** → leave blank, or enter `QA pass`.
  11. Check the **Preview** card at the bottom: it should show a non-zero "Monthly installment", "Total interest", "Total payment", and the first few schedule rows.
  12. Tap **"Create loan"**.
- **Sample test data**: as in the steps above.
- **Expected UI result**: the sheet closes; the fund screen's "Loan" section now shows "This fund's bank loan" with a **"View loan"** button.
- **Expected Firestore result**: a new `users/{uid}/groupFundLoans/{loanId}` document with `sanctionedPrincipal: 120000`, `interestBearingPrincipal: 100000`, `annualRatePct: 12`, `tenureMonths: 12`, `status: "active"`, a 12-row frozen `schedule`, and one `allocations` entry covering both members from the first period. The fund's own document gets `activeLoanId` set to the new loan's id.
- **Expected account balance impact**: **none** — loan creation never touches any account balance.
- **Pass criteria**: loan document exists with the fields above; "View loan" button appears; no account balance changed.
- **Fail criteria**: sheet shows an error and won't submit with valid data; loan document missing or has different values than entered; any account balance changed; "Start a loan" still shown after a successful submit.

---

### GL-MT-002 — Verify principal, interest rate, tenure and amortization schedule

- **Preconditions**: GL-MT-001 completed.
- **Navigation path**: fund screen → **"View loan"**.
- **Exact steps**:
  1. On the Loan screen's **"Loan overview"** section, read: "Sanctioned principal", "Interest-bearing principal", "Annual rate", "Tenure", "Monthly installment", "Outstanding (actual)".
  2. Scroll to **"Projected amortization schedule"** (subtitle shows "Frozen at setup · total projected interest … · total payment …").
  3. Count the schedule rows — should be exactly 12 (one per `#installment · month`), each showing principal/interest/projected closing.
- **Sample test data**: n/a (verification only).
- **Expected UI result**: "Sanctioned principal" = ₹1,20,000; "Interest-bearing principal" = ₹1,00,000; "Annual rate" = 12%; "Tenure" = 12 months; "Outstanding (actual)" = ₹1,00,000 (nothing repaid yet); 12 schedule rows, each row's principal+interest = that row's payment, and the running "projected closing" reaches ₹0.00 (or very close to it) by the 12th row.
- **Expected Firestore result**: the loan document's `schedule` array has 12 entries whose stored `principal`/`interest`/`payment`/`closing` match what's shown on screen exactly (the UI never recalculates this — it reads the frozen array).
- **Expected account balance impact**: none.
- **Pass criteria**: all figures match what was entered in GL-MT-001; schedule math is internally consistent (each row's principal+interest = payment; the running closing balance reaches ~₹0 by month 12).
- **Fail criteria**: any displayed figure disagrees with what was entered; schedule has a row count other than 12; a row's principal+interest ≠ its payment; the closing balance doesn't reach ~₹0 by the last row.

---

### GL-MT-003 — Record bank disbursement

- **Preconditions**: GL-MT-001 completed; loan status is active; "Disbursed so far" shows ₹0 ("Not yet disbursed").
- **Navigation path**: Loan screen → **"Record bank disbursement"** button (shown only while `disbursed === 0`).
- **Exact steps**:
  1. The **"Record bank disbursement"** sheet opens.
  2. **Amount received (₹) \*** → enter `120000` (the full sanctioned amount — **do not assume the full amount must be disbursed**; entering a lower figure like `100000` is equally valid and recommended as a second pass of this same test case, per this feature's own business rule).
  3. **Date** → leave as today, or pick another date.
  4. **Bank reference (optional)** → enter `UTR123456`.
  5. **Note (optional)** → leave blank.
  6. Tap **"Record disbursement"**.
- **Sample test data**: `120000` (full) on the first run; try `100000` (partial) on a fresh loan in a repeat pass to confirm partial disbursement is accepted too.
- **Expected UI result**: sheet closes; "Disbursed so far" updates to the entered amount; "Remaining to disburse" updates to (sanctioned − entered); the **"Record bank disbursement"** button disappears (one-shot by design — it never reappears on this loan, even if you entered less than the sanctioned amount).
- **Expected Firestore result**: a new `groupFundEvents` document, `kind: "loan_disbursement"`, `amount` = what you entered; the loan's `totals.disbursedPrincipal` increments by that amount; the fund's `totals.held`/`byPurpose.{loanId's purpose}.held` increments by the same amount (loan proceeds now "held" by the fund).
- **Expected account balance impact**: **none** — per this feature's core business rule, a disbursement never credits any personal account and is never counted as income. Confirm no account's `currentBalance` changed.
- **Pass criteria**: figures update correctly; button disappears; no account balance changed; no new `accountEntries` document was created for this event.
- **Fail criteria**: any account balance changed; the disbursement button still visible afterward; a second disbursement is ever accepted on the same loan; an `accountEntries` document was created and linked to this event.

---

### GL-MT-004 — Collect member-wise monthly contributions

- **Preconditions**: GL-MT-001 completed (disbursement not required first).
- **Navigation path**: Loan screen → **"Member dues"** section → tap a member row showing "Not paid" or "Partly paid" (e.g. `Ravi`).
- **Exact steps**:
  1. The **"Add contribution"** sheet opens, pre-filled: **Purpose** is a fixed, disabled chip (see GL-MT-005), **Amount** is pre-filled with that member's pending due.
  2. **Received in \*** → select your bank/cash account chip.
  3. **Date** → leave as today.
  4. **Note (optional)** → leave blank.
  5. Tap **"Add contribution"** (the primary button, same label as the sheet title).
- **Sample test data**: whatever `Ravi`'s pending amount shows (e.g. if the installment is ₹8,885 split 2 ways, ~₹4,443).
- **Expected UI result**: sheet closes; `Ravi`'s row under "Member dues" now shows "Paid" (chip color/state — **exact color requires visual confirmation**) and the amount received.
- **Expected Firestore result**: a new `groupFundEvents` document, `kind: "contribution"`, `memberId` = Ravi's id, `purposeId` = the loan's repayment purpose, `amount` = what you entered; the fund's `totals.contributions`/`held` and the chosen account's `heldByAccount` entry increment by that amount.
- **Expected account balance impact**: the chosen account's `currentBalance` **increases** by the contribution amount (money genuinely entering that account — a real account entry, `source: "group_fund_contribution"`, is created and linked).
- **Pass criteria**: member's status flips to "Paid"; account balance increases by exactly the contribution amount; a linked account entry exists.
- **Fail criteria**: member status unchanged or wrong; account balance unchanged or changed by the wrong amount; no linked account entry; the contribution was recorded against a different purpose than the loan's own.

---

### GL-MT-005 — Verify purpose locking for loan contributions

- **Preconditions**: the "Add contribution" sheet from GL-MT-004 is open (or open it again for a different member).
- **Navigation path**: same as GL-MT-004, steps 1–2 — stop before submitting and inspect the **Purpose** field specifically.
- **Exact steps**:
  1. Look at the field labeled **"Purpose \*"**.
  2. Confirm it renders as a single, non-interactive chip showing the loan's own purpose name (e.g. `Loan repayment`) — not a row of selectable purpose chips like the fund's own ordinary "Add contribution" flow (reachable separately from the fund screen's own "Add contribution" button, which lets you pick among all the fund's purposes).
  3. Try tapping the chip.
- **Sample test data**: n/a (verification only).
- **Expected UI result**: the Purpose chip is visibly disabled/selected and does not respond to a tap; no other purpose can be chosen from this sheet. (The chip's accessibility label is `"Purpose {name}, fixed"` — confirms this is intentional, not a rendering bug.)
- **Expected Firestore result**: whatever contribution you do submit from here always carries the loan's own `purposeId`, never a different one — confirm after submitting (GL-MT-004) that the written event's `purposeId` matches the loan's `purposeId` field exactly.
- **Expected account balance impact**: n/a for this test case specifically (covered by GL-MT-004).
- **Pass criteria**: purpose chip is locked/disabled and unresponsive to taps; the submitted event's purpose always matches the loan's own.
- **Fail criteria**: the purpose chip is tappable/changeable from this entry point; a contribution collected from the Loan screen ends up linked to a different purpose than the loan's.

---

### GL-MT-006 — Record actual bank repayment with principal/interest split

- **Preconditions**: GL-MT-003 (disbursement) completed; the fund holds some money in the loan's repayment purpose (from GL-MT-004 contributions, or directly from the disbursed amount if that purpose received it — check "Member dues"/the purpose balance before proceeding; top up with a couple of contributions first if needed to comfortably cover the repayment below).
- **Navigation path**: Loan screen → **"Bank repayments (actual)"** section → **"Record a bank repayment"** button.
- **Exact steps**:
  1. The **"Record a bank repayment"** sheet opens.
  2. **Amount (₹) \*** → enter `8885` (a realistic single-installment figure for this loan's terms — adjust to whatever your actual EMI/held balance supports).
  3. **Principal part \*** → enter `7885`.
  4. **Interest part \*** → enter `1000` (principal + interest must equal the amount — `7885 + 1000 = 8885`).
  5. **Paid from \*** → select an account chip (this account need not be the same one dues were collected into).
  6. **Date** → leave as today.
  7. **Paid to (optional)** → e.g. `SBI`.
  8. **Reference (optional)** → e.g. `UTR7788`.
  9. **Note (optional)** → leave blank.
  10. Tap **"Record repayment"**.
- **Sample test data**: as above; principal+interest must always sum exactly to the amount, or the sheet should refuse before you can even reach the server (client-side `groupFundSplitOk`-equivalent check).
- **Expected UI result**: sheet closes; "Repayment progress (actual)" updates "Principal repaid"/"Interest paid"; "Outstanding (actual)" on the overview decreases by the principal portion; the new repayment appears as a row under "Bank repayments (actual)".
- **Expected Firestore result**: a new `groupFundEvents` document, `kind: "payout"`, `principalPart: 7885`, `interestPart: 1000`, `amount: 8885`, linked to the loan (`loanId`); the loan's `totals.principalRepaid`/`interestPaid` increment exactly by those parts, and `totals.outstanding` decreases by the principal part; the fund's held total in the loan's purpose decreases by the full amount.
- **Expected account balance impact**: the chosen "Paid from" account's `currentBalance` **decreases** by the full repayment amount (`8885`), via a linked account entry (`source: "group_fund_payout"`).
- **Pass criteria**: all figures above match exactly; account balance decreases by exactly the repayment amount; `reconcileGroupLoan`/`reconcileGroupFund` would report zero discrepancy (you can confirm this by inspecting the emulator's Firestore data directly if you have emulator UI access, or simply trust the automated test suite's equivalent coverage and focus this pass on the UI/data linkage itself).
- **Fail criteria**: principal+interest accepted when they don't sum to the amount; account balance changed by the wrong figure or not at all; the repayment recorded against the wrong loan/purpose; "Outstanding (actual)" doesn't decrease by the principal part.

---

### GL-MT-007 — Validate insufficient group held balance

- **Preconditions**: same loan; deliberately pick a repayment amount **larger than what the loan's repayment purpose currently holds** (check the held figure first — e.g. if only ₹3,000 is held, try to repay ₹8,885).
- **Navigation path**: Loan screen → **"Record a bank repayment"**.
- **Exact steps**:
  1. **Amount (₹) \*** → enter an amount known to exceed what's currently held (e.g. `8885` when only `3000` is held).
  2. **Principal part \*** / **Interest part \*** → any split summing to that amount (e.g. `7885` / `1000`).
  3. **Paid from \*** → select an account.
  4. Tap **"Record repayment"**.
- **Sample test data**: deliberately oversized amount as above. This is the business-rule check Phase 6A put in place — **there is no "organiser advance" workaround anymore**: the repayment must simply be refused, not silently topped up from the organiser's own pocket.
- **Expected UI result**: an error message appears (exact text per `groupFundMessages.ts`: **"That's more than this purpose holds."**) and the repayment is **not** recorded — the sheet stays open so you can correct the amount.
- **Expected Firestore result**: **no new event, no change to any total.** Confirm the loan's `totals` and the fund's held figures are byte-for-byte unchanged from before the attempt.
- **Expected account balance impact**: none.
- **Pass criteria**: the attempt is refused with the message above; nothing changed in Firestore or any account balance.
- **Fail criteria**: the repayment is accepted despite exceeding held funds (a serious regression — this is exactly the organiser-advance mechanic Phase 6A retired); any partial write happens (an event created without the corresponding totals, or vice versa); the error message is missing, unclear, or the app crashes instead of showing it.

---

### GL-MT-008 — Undo a repayment

- **Preconditions**: GL-MT-006 completed (at least one repayment recorded); loan status is **active** (not yet closed).
- **Navigation path**: Loan screen → **"Bank repayments (actual)"** → tap the repayment row you want to undo.
- **Exact steps**:
  1. An action menu titled **"This repayment"** appears with options **"Undo"** and **"Correct details"**.
  2. Tap **"Undo"**.
  3. A confirmation dialog appears (title: `"Undo this payout?"` pattern per the fund's own generic confirm — **exact wording for this specific case requires visual confirmation**, since the Loan screen's own `onRepaymentPress` routes a plain repayment through the same generic `actions.reverse` confirmation the main fund screen uses).
  4. Confirm.
- **Sample test data**: n/a — undo the repayment created in GL-MT-006.
- **Expected UI result**: the repayment row now shows struck-through text and "Undone" in its detail line; "Repayment progress (actual)"'s principal/interest figures revert to what they were before that repayment; "Outstanding (actual)" goes back up by the same principal amount.
- **Expected Firestore result**: a new `groupFundEvents` document, `kind: "reversal"`, `reversedKind: "payout"`, `reversalOf` = the original event's id, with matching amount/principal/interest; the loan's totals move back by exactly the original amounts; the account balance is restored.
- **Expected account balance impact**: the account the repayment was originally paid from has its balance **restored** (credited back by the exact original amount).
- **Pass criteria**: all figures revert exactly; the original repayment event is kept (struck through, not deleted) — confirm it's still present in the history, just marked undone; a second "Undo" attempt on the same (now-undone) row is not offered.
- **Fail criteria**: figures don't revert exactly; the original event disappears instead of being marked undone; the row can be undone twice; account balance not restored or restored incorrectly.

---

**Also verify, as the second half of this test case**: **Undo is hidden once the loan is closed.**
- **Navigation path**: close the loan first (GL-MT-012), then return to "Bank repayments (actual)" and tap any repayment row.
- **Expected UI result**: the action menu now offers **only "Correct details"** — no "Undo" option at all (per Phase 5B's own requirement, re-verified current in source: `canUndo = loan.status === "active"`).
- **Pass criteria**: "Undo" absent from the menu on a closed loan.
- **Fail criteria**: "Undo" still appears on a closed loan (even if it would ultimately be refused server-side, offering it at all is the defect being tested here).

---

### GL-MT-009 — Correct repayment details

- **Preconditions**: at least one repayment recorded (GL-MT-006); **`GROUP_LOAN_ADVANCE_OPS_ENABLED` remains unset/disabled, as required.**
- **Navigation path**: Loan screen → "Bank repayments (actual)" → tap a repayment row → **"Correct details"**.
- **Exact steps**:
  1. The **"Correct this repayment"** sheet opens, pre-filled with the original amount/principal/interest/account/recipient/reference.
  2. Change **Amount (₹)**, **Principal part**, or **Interest part** to a corrected figure (principal+interest must still sum to the amount).
  3. Tap **"Save correction"**.
- **Sample test data**: e.g. change the amount from `8885` to `8900` (adjust principal/interest to match).
- **Expected UI result, marked explicitly as an expected blocking scenario**: this is expected to **fail**, surfacing an error — the trusted backend this action depends on (`correct_repayment`) is gated behind `GROUP_LOAN_ADVANCE_OPS_ENABLED`, which must stay disabled per this QA pass's own rules. Per `services/groupFunds/groupLoanAdvanceRemote.ts`'s own 503 handling, the expected message is: **"This isn't available yet. Please use the usual way to record this."** The sheet should stay open (not crash, not silently succeed) so you can cancel out.
- **Expected Firestore result**: **no change at all** — no new event, no change to any total. This is the correct, safe outcome while the flag is disabled, not a bug to "fix" during this QA pass.
- **Expected account balance impact**: none.
- **Pass criteria**: the attempt fails cleanly with the message above (or an equivalent clear, non-crashing error); nothing in Firestore changes; the app remains fully usable afterward (no stuck spinner, no crash).
- **Fail criteria**: the app crashes; the spinner never stops; a confusing or blank error appears instead of the message above; **or** — a genuine regression worth flagging immediately — the correction actually succeeds despite the flag being disabled (this would mean the flag isn't gating what it's supposed to).

---

### GL-MT-010 — Propose and approve member allocation changes

- **Preconditions**: GL-MT-001 completed; loan is active.
- **Navigation path**: Loan screen → scroll to **"Member allocations"** section → **"Propose an allocation change"**.
- **Exact steps**:
  1. The **"Propose an allocation change"** sheet opens.
  2. **Effective from** → use the ‹ › steppers to move to a **future** month (at least one month ahead of the current one — the minimum selectable month is enforced automatically).
  3. **Who shares the loan \*** → deselect `Sita`, leaving only `Ravi` selected (to make the change visibly different from the current 50/50 split).
  4. **Note (optional)** → enter `Sita opted out from next month`.
  5. Tap **"Review change"**.
  6. A confirmation dialog titled **"Approve this allocation change?"** appears, summarizing who will share the loan from which month.
  7. Tap **"Approve and save"**.
- **Sample test data**: as above.
- **Expected UI result**: sheet closes; under "Member allocations", a new **"Scheduled for later"** group appears (see GL-MT-011); the **"Current"** group is unchanged for the present month.
- **Expected Firestore result**: the loan's `allocations` array gains exactly one new entry (`effectivePeriod` = the future month chosen, `memberIds: ["<Ravi's id>"]`, `approvedBy` = your own uid, `approvedAtMs` set) — every earlier entry in the array is byte-for-byte unchanged.
- **Expected account balance impact**: none — allocation changes never move money.
- **Pass criteria**: new allocation appended correctly; all earlier allocations preserved exactly; approval required a real confirmation tap, not a default.
- **Fail criteria**: an earlier allocation entry is altered or removed; the change applies to the current month instead of the future one chosen; the sheet allows submission with zero members selected; no confirmation dialog appears before saving.

---

### GL-MT-011 — Verify future-effective allocation changes

- **Preconditions**: GL-MT-010 completed.
- **Navigation path**: Loan screen → "Member allocations" section (no further navigation needed).
- **Exact steps**:
  1. Confirm the **"Current"** group still lists both `Ravi` and `Sita` with "Equal share of principal · {current month} installment".
  2. Confirm a separate **"Scheduled for later"** group lists only `Ravi`, labeled "From {the future month you chose}", with your note shown.
  3. Confirm there is **no** "Earlier" group yet (none existed before this change, since this loan only ever had its original creation-time allocation, which is still "Current").
  4. Go to **"Member dues"** and check the *current* month's due split — it should still show both `Ravi` and `Sita` owing their share, unaffected by the future change.
- **Sample test data**: n/a (verification only).
- **Expected UI result**: "Current" and "Scheduled for later" are visually distinct, separately labeled groups — never merged into one list; the current month's dues are computed from the old (2-member) allocation, not the new one.
- **Expected Firestore result**: n/a beyond GL-MT-010 (this is a read-only verification of the same write).
- **Expected account balance impact**: none.
- **Pass criteria**: current-month behavior is completely unaffected by a future-dated change; the two groups are clearly separated on screen.
- **Fail criteria**: the current month's dues split changes prematurely (before the effective month arrives); the two allocation groups are confusingly merged or mislabeled.

---

### GL-MT-012 — Close a fully repaid loan

- **Preconditions**: the loan's "Outstanding (actual)" is ₹0 (or within ₹0.005) — record enough additional repayments via GL-MT-006 to fully pay off principal first; this will likely take several repayment entries across this QA session, so plan accordingly (or create a second, smaller test loan specifically to reach closure quickly, e.g. ₹10,000 principal, 1-month tenure).
- **Navigation path**: Loan screen → **"Close this loan"** (only shown when outstanding ≈ 0).
- **Exact steps**:
  1. Tap **"Close this loan"**.
  2. A confirmation dialog titled **"Close this loan?"** appears: "Marks it fully repaid and archives its purposes. You can reopen it later if a correction needs to change its principal."
  3. Tap **"Close loan"**.
- **Sample test data**: n/a.
- **Expected UI result**: the "Loan overview" subtitle changes from "Active" to **"Closed"**; "Close this loan" disappears; **"Reopen this loan"** appears instead; "Record a bank repayment" disappears from "Bank repayments (actual)" (subtitle changes to "Closed — no further repayments can be recorded").
- **Expected Firestore result**: the loan's `status` becomes `"closed"`, `closedAtMs` is set; the fund's purposes tied to this loan become archived; the fund's `activeLoanId` is cleared (so a new loan could be started on this fund afterward, if desired).
- **Expected account balance impact**: none — closing is a status change only.
- **Pass criteria**: all of the above; the loan's full history (schedule, every repayment/reversal event, every allocation) remains exactly as it was — closing never rewrites history.
- **Fail criteria**: closing is offered while outstanding > ₹0.005; any historical event is altered or removed; the fund's purposes aren't archived; account balances change.

---

### GL-MT-013 — Reopen a closed loan with a mandatory reason

- **Preconditions**: GL-MT-012 completed.
- **Navigation path**: Loan screen (now showing "Closed") → **"Reopen this loan"**.
- **Exact steps (negative case first)**:
  1. The **"Reopen this loan"** sheet opens.
  2. Leave **Reason \*** blank and tap **"Review and reopen"**.
  3. **Expected**: an error toast appears — **"Give a reason for reopening this loan."** — and nothing is submitted.
- **Exact steps (positive case)**:
  4. Enter a reason, e.g. `Correcting a repayment amount from the bank statement`.
  5. Tap **"Review and reopen"**.
  6. A confirmation dialog titled **"Reopen this loan?"** appears, repeating your reason back to you.
  7. Tap **"Approve and reopen"**.
- **Sample test data**: reason text as above (any non-empty string ≤ 500 characters).
- **Expected UI result**: sheet closes; "Loan overview" subtitle returns to **"Active"**; "Reopened {date}" appears under the stats; "Record a bank repayment" and "Close this loan" (once outstanding is back above zero, if a correction changes it) become available again as appropriate.
- **Expected Firestore result**: the loan's `status` returns to `"active"`, `reopenedAtMs` is set, and exactly one new entry is appended to `reopenHistory` (`reason`, `by` = your uid, `atMs`) — any earlier reopen history entries (none expected on a first pass) are preserved unchanged.
- **Expected account balance impact**: none.
- **Pass criteria**: the blank-reason attempt is refused with the exact message above; the reasoned attempt succeeds and is recorded in `reopenHistory`; the loan's schedule/principal/historical events remain untouched by reopening itself (only a later correction, not covered by this test case alone, would change the principal).
- **Fail criteria**: reopening succeeds with a blank or whitespace-only reason; `reopenHistory` isn't recorded or overwrites a prior entry instead of appending; any historical data changes.

---

### GL-MT-014 — Verify historical repayment and schedule information

- **Preconditions**: by this point in the QA pass, the loan has at least one repayment, one undo, and possibly a close/reopen cycle behind it.
- **Navigation path**: Loan screen → scroll through "Repayment progress (actual)", "Bank repayments (actual)", and "Projected amortization schedule".
- **Exact steps**:
  1. Confirm every repayment you recorded (including the one you undid in GL-MT-008) is still listed under "Bank repayments (actual)" — the undone one struck through and marked "Undone", never removed.
  2. Confirm the caption under this list accurately describes whether more history exists ("…older entries exist and may include more" vs. "…nothing older remains") rather than silently implying completeness.
  3. Confirm "Projected amortization schedule" still shows the exact same 12 rows from GL-MT-002, completely unchanged by any repayment, undo, close, or reopen you performed since.
  4. Confirm the "Member allocations" section still shows every historical allocation (the "Earlier"/"Current"/"Scheduled for later" groups), none rewritten.
- **Sample test data**: n/a (verification only).
- **Expected UI result / Expected Firestore result**: the frozen schedule is never recalculated or mutated by any event; every historical event (repayment, reversal, allocation, reopen) remains permanently in the event history, visible and correctly labeled.
- **Expected account balance impact**: none (verification only).
- **Pass criteria**: nothing historical was ever silently altered, hidden, or recalculated.
- **Fail criteria**: any historical figure changed after the fact; the undone repayment disappeared instead of staying struck-through; the schedule shows different numbers than it did at creation.

---

### GL-MT-015 — Verify navigation and screen restoration

- **Preconditions**: the loan and fund from this QA pass exist in whatever state you've left them.
- **Navigation path**: exercise back-navigation from every screen state below.
- **Exact steps**:
  1. From the Loan screen, tap **"Go back"** → confirm you land back on the fund screen (`Dokra QA`), not the Ledger list.
  2. From the fund screen, tap **"Go back"** → confirm you land on the Ledger screen, with the "Group funds" tab still selected.
  3. Navigate to the Loan screen again, then use your browser's own back button (not the in-app one) → confirm the app doesn't crash or show a blank screen.
  4. Navigate to a Group Loan URL for a fund with **no** active loan (e.g. temporarily open a different, loan-less fund's `/loan` route directly, if you can construct the URL, or just note this is the "No active loan" case) → confirm the **"No active loan"** empty state renders instead of crashing.
  5. While the Loan screen's data is loading (refresh the page while on it, or throttle your network in browser dev tools) → confirm a loading spinner shows, not a blank or broken layout.
- **Sample test data**: n/a (navigation verification only).
- **Expected UI result**: every back-navigation returns to the logically correct previous screen; no dead ends, crashes, or blank screens in any state (loading, error, empty, active, closed).
- **Expected Firestore result**: n/a.
- **Expected account balance impact**: n/a.
- **Pass criteria**: all of the above hold in every state tried.
- **Fail criteria**: any back-navigation lands on the wrong screen, a blank screen, or crashes the app.

---

## 5. Final QA execution checklist

Copy this into your own notes and mark each as you go. Do not mark PASS unless you actually performed the steps and observed the result yourself.

- [ ] GL-MT-001 — Create a Group Loan
- [ ] GL-MT-002 — Verify principal, interest rate, tenure and amortization schedule
- [ ] GL-MT-003 — Record bank disbursement (try both a full and a partial amount across two passes)
- [ ] GL-MT-004 — Collect member-wise monthly contributions
- [ ] GL-MT-005 — Verify purpose locking for loan contributions
- [ ] GL-MT-006 — Record actual bank repayment with principal/interest split
- [ ] GL-MT-007 — Validate insufficient group held balance (must be refused, no organiser-advance fallback)
- [ ] GL-MT-008 — Undo a repayment (active loan) + confirm Undo is hidden once closed
- [ ] GL-MT-009 — Correct repayment details (expected 503/blocked while the flag is disabled — do not enable it)
- [ ] GL-MT-010 — Propose and approve member allocation changes
- [ ] GL-MT-011 — Verify future-effective allocation changes don't affect the current month
- [ ] GL-MT-012 — Close a fully repaid loan
- [ ] GL-MT-013 — Reopen a closed loan (blank-reason refusal + reasoned success)
- [ ] GL-MT-014 — Verify historical repayment and schedule information survives everything above
- [ ] GL-MT-015 — Verify navigation and screen restoration in every state

**When you're done**, consider recording your results back into `docs/GROUP_LOAN_PHASE_7B_1_MANUAL_QA.md` (or a new dated file) in the PASS/FAIL/BLOCKED format that document already uses, so the production-readiness verdict in `docs/GROUP_LOAN_PHASE_7A_PRODUCTION_READINESS_AUDIT.md` can be updated with real evidence instead of "not yet performed."
