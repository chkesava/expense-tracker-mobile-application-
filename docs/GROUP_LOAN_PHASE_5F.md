# Group Loan, Phase 5F: Group Funds Business Scope Alignment Audit

**Scope: audit only.** No production code, Firestore rules, builders, or Supabase schema was changed. `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched. Nothing deployed, nothing committed, no historical data touched. This re-verifies against **current source** across Phases 2.1–5E, not against prior phase summaries.

## 1. Current implementation vs. the intended business model

The intended model (per this brief): Group Funds is **group-level money monitoring and collection only**. The organiser monitors, collects, tracks dues, records actual bank repayments, and compares schedule vs. actual — nothing more. The organiser must never become a personal lender/borrower to the group.

**Reading the full implementation against this, one clean line falls out of the code itself:** everything in Group Funds/Group Loan is built this way **except one deliberately-named subsystem** — "the organiser's advance" — which exists specifically, and only, to let the organiser personally cover a group shortfall and be owed it back. That subsystem is the sole violation. It was never a side effect of something else; it is its own named feature, traceable from Phase 2.1 onward, and it can be identified and separated cleanly.

## 2. Features that correctly match the requirement (no change needed)

- **Loan disbursement** (`buildLoanDisbursement`, `shared/utils/groupFundWrites.ts:~1523-1539`): writes **no account entry at all** and is explicitly, by its own comment, "never classified as personal income" — the bank disbursement is a group-level fact only. Confirmed compliant.
- **Loan principal / outstanding**: `shared/utils/netWorth.ts:88` states outright, in its own comment, "A group loan's own outstanding principal is never an input here" — it is never counted as the organiser's personal liability anywhere in net worth. Confirmed compliant.
- **Ordinary bank repayment** (`buildLoanRepayment` without `input.advance`): debits the paying account for exactly the amount actually drawn from the group's own held, collected money — real money the organiser is physically holding for the group, which is the pre-existing, already-approved Group Funds design (`SPENDLY-678`/`SPENDLY-683`), not something Group Loan introduced. This is "money monitoring," not lending: the organiser never pays more than the group already has.
- **Member contributions and dues** (`GroupFundLoanDuesSection.tsx`, `groupLoanMemberDues`, `memberDuesFor`): tracks pending/collected status per member, entirely at the group level; never creates a personal obligation for the organiser.
- **Member allocation changes**: effective-dated, append-only, group-level only.
- **Loan closure / reopening**: group-level status transitions; no personal-finance touchpoint.
- **A repayment correction that fixes a plain amount/principal-interest-split typo** (no advance involved): a legitimate "group-level accounting correction," unrelated to personal lending — this must be kept.

## 3. Features that violate or unnecessarily complicate the requirement

### 3.1 The core violation: "organiser advance" on a repayment

**File/field:** `shared/utils/groupFundWrites.ts` — `LoanRepaymentInput.advance` (line 1434), `fundAfterAdvanceCredit` (lines 1444-1452), the advance branch of `buildLoanRepayment` (lines 1488-1511).

**What it actually does, read from the code, not the comments:** when `input.advance` is set, the function:
1. Computes a **virtual** top-up of the fund's held money (`fundAfterAdvanceCredit`) purely so the payout-size check (`payoutIssues`) passes — i.e., it lets the organiser record a repayment **larger than what the group has actually collected**.
2. Still writes one real `GroupFundAccountEntry` (`direction: "debit"`) on `input.accountId` for the **full** repayment amount (line 631-641, via `payoutParts`) — a real personal account balance reduction, exactly as large as if the organiser had just paid the bank out of pocket. The code's own comment at line 1431 even says so: "the bank debit above is the only balance change, and the advance is owed back to the organiser."
3. Increments `loan.totals.advanced` (an explicit, formal IOU balance the group now owes the organiser).

This is precisely "the organiser personally advances money for group shortfalls" and "creates personal... lending[/]obligations for the organiser" — the two things the brief says must never happen. It is not an edge case or an accident; it is the documented, intended purpose of this code path.

**Compounding problem (independent of the scope question, but makes the violation worse):** per Phase 5E, the receivable this creates (`totalGroupLoanAdvancesOwed`) is **never actually wired into net worth or runway** (`useUnifiedNetWorth.ts`, `scripts/lib/snapshotDailyCore.ts`, `useRunwaySources.ts` all leave `groupFundAdvancesOwed` at its default of 0). So today, if this were ever used, the organiser's real personal account would drop by the full amount with **no offsetting asset shown anywhere** — a silent net-worth understatement on top of being the wrong feature to have at all.

### 3.2 Advance reimbursement

**File:** `shared/utils/groupFundWrites.ts:1607-1648` (`buildAdvanceReimbursement`), `components/groupFunds/GroupLoanAdvanceReimbursementSheet.tsx`, the "Pay back the organiser" button in `app/(app)/group-funds/[id]/loan.tsx`.

This is the other half of the same IOU: it exists purely to let the group pay the organiser back for 3.1's advance. If 3.1 is removed, there is nothing left to reimburse, and this entire path becomes moot.

### 3.3 Trusted-backend "repay with advance" and its reversal

**Files:** `netlify/functions/group-loan-advance-ops.ts`, `shared/utils/groupLoanAdvanceOpsCore.ts` (`repay_with_advance` mode, and the advance-aware branch of `reverse_repayment`), `hooks/useGroupLoanAdvanceActions.ts`, `services/groupFunds/groupLoanAdvanceRemote.ts`, `shared/utils/groupLoanAdvanceGuard.ts`.

A repayment that carries an advance exceeds the Firestore rule-evaluation budget (Phase 3A.3), which is the entire reason a trusted (Admin SDK) backend was built for it. **This backend's `correct_repayment` mode is still needed independent of advance** (Phase 5C/5D confirm any closed-loan correction, advance or not, exceeds the ordinary-path budget) — that mode must be kept. Only `repay_with_advance` and the advance-aware branch of `reverse_repayment` exist solely to serve the mechanic in 3.1, and become dead code once it's removed.

### 3.4 Data fields carrying the IOU

**File:** `shared/types/groupFundLoan.ts` — `GroupLoan.totals.advanced` (line 141), `totals.advanceRepaid` (line 142), `GroupFundEvent.advanceAmount` (line 215). These are the formal "owed to the organiser" ledger this feature maintains. They are the data-model expression of the thing the business now says must not exist.

### 3.5 Firestore rules surface built for the advance mechanic

**File:** `firestore.rules` — `groupFundLoanAdvanceRepaidDelta(ev)`, the `advanced`/`advanceRepaid` bound inside `groupFundLoanTotalsOk`, and the entire Phase 5C/5D investigation (`docs/GROUP_LOAN_PHASE_5C.md`, `GROUP_LOAN_PHASE_5D.md`) into whether `advanceRepaid` can be tied exactly to its event. All of this complexity — including a full phase (5D) spent measuring and reverting a rule change — exists only because the advance mechanic exists. Removing 3.1/3.2 removes the need for any of it, including the still-open "advanceRepaid not cross-checked against its event" gap, which stops being a risk once there's no advance to misreport.

### 3.6 Net-worth and runway plumbing built to formalize the receivable

**Files:** `shared/utils/groupLoanMath.ts` (`groupLoanAdvanceOwed`, `totalGroupLoanAdvancesOwed`), `shared/utils/netWorth.ts` (`groupFundAdvancesOwed`/`groupFundAdvanceAssets` parameter and asset line), `shared/utils/runwaySources.ts:105-113` (`groupFundAdvances` runway source).

**This directly supersedes Phase 5E's own top recommendation.** Phase 5E's #1 priority fix was "wire `totalGroupLoanAdvancesOwed` into net worth, since the architecture was already built for it." **That recommendation must now be retracted, not implemented** — finishing that wiring would formalize exactly the personal-lending relationship this phase's business requirement excludes. The correct fix, per this phase, is the opposite: remove the mechanism these functions support, not complete its wiring.

## 4. Unnecessary complexity this mechanic introduced

- A second, parallel "owed" concept (`advanced`/`advanceRepaid`) alongside the loan's own principal/interest totals, on a feature that is otherwise a clean three-number model (`disbursedPrincipal`, `principalRepaid`, `interestPaid`).
- A whole trusted-backend mode (`repay_with_advance` + advance-aware `reverse_repayment`) that would not need to exist without it.
- Three full audit phases' worth of rule-budget investigation (3A.3, 5C, 5D) specifically about this one field.
- Net-worth/runway parameters (`groupFundAdvancesOwed`) that have existed since Phase 2.2 and have never been wired to anything real — three phases of plumbing for a feature direction the business is now reversing.
- A UI control (the "Organiser advance" field in `GroupLoanRepaymentSheet.tsx`) and a whole separate sheet (`GroupLoanAdvanceReimbursementSheet.tsx`) for a scenario ("organiser personally covers the shortfall") the business says should not be modeled at all — the correct behavior for a real shortfall is simply: the repayment can't be recorded for more than the group currently holds; the gap stays visible as pending member dues (already tracked, unaffected by any of this) until collected.

## 5. Recommended removals, with impact analysis

**Important mitigating fact, confirmed this phase:** `GROUP_LOAN_ADVANCE_OPS_ENABLED` is not set to `"true"` anywhere in this repo's own config (`netlify.toml`, scripts, or any checked-in env reference) — only code and docs reference the variable name. Combined with Phase 5E's confirmation that the flag gates `repay_with_advance`/`reverse_repayment`(-of-advance)/`correct_repayment` server-side, **the advance mechanic has, to the best of what this repo can confirm, never been reachable in production** — meaning there is very likely **zero real user data** using `advanceAmount`/`totals.advanced`/`totals.advanceRepaid` today. This cannot be verified with certainty without reading production Firestore (explicitly out of scope), but nothing in-repo contradicts it, and it substantially lowers the risk of any removal.

| Remove / change | Files | Impact if removed |
|---|---|---|
| `LoanRepaymentInput.advance`, `fundAfterAdvanceCredit`, the advance branch of `buildLoanRepayment` | `shared/utils/groupFundWrites.ts` | A repayment can no longer exceed what the group currently holds. This is the intended behavior per the new requirement — a real shortfall surfaces as pending member dues, not a personal top-up. **No historical data deleted**; if any advance-carrying repayment event exists historically, it remains readable (the type field stays optional) even after the write path is retired. |
| `buildAdvanceReimbursement`, "Pay back the organiser" UI, `GroupLoanAdvanceReimbursementSheet.tsx` | `shared/utils/groupFundWrites.ts`, `app/(app)/group-funds/[id]/loan.tsx`, `components/groupFunds/` | Nothing left to reimburse once 3.1 is gone. Remove together. |
| `repay_with_advance` mode + advance-aware `reverse_repayment` branch | `netlify/functions/group-loan-advance-ops.ts`, `shared/utils/groupLoanAdvanceOpsCore.ts` | **Keep `correct_repayment`** — it is needed independent of advance (budget-exceeding corrections happen regardless). Only the advance-specific modes/branches are removable. |
| `useGroupLoanAdvanceActions.ts`, `groupLoanAdvanceRemote.ts`, `groupLoanAdvanceGuard.ts` | `hooks/`, `services/groupFunds/`, `shared/utils/` | These exist only to drive the two advance-specific trusted-backend modes above; retire alongside them. The guard/remote-client pattern itself (online-only de-dup for a trusted-backend call) should be **kept** for `correct_repayment`'s own continued use, just not under an "advance" name. |
| "Organiser advance" input field in `GroupLoanRepaymentSheet.tsx` | `components/groupFunds/` | Repayment form reverts to its plain amount/principal/interest/account inputs only. |
| `totals.advanced` / `totals.advanceRepaid` / `advanceAmount` fields | `shared/types/groupFundLoan.ts` | **Do not delete from the type or from history** — mark the write path retired, keep the fields optional/readable so any pre-existing (even if believed zero) historical event or loan document still renders without a crash. A future, separate cleanup phase can decide whether to purge them once production data is confirmed clean. |
| `groupFundLoanAdvanceRepaidDelta`, the `advanced`/`advanceRepaid` bound in `groupFundLoanTotalsOk` | `firestore.rules` | Simplify once no write path produces these fields going forward — but rules must still tolerate reading historical documents that may carry them; removal needs its own careful, separately-reviewed pass given this is the project's most sensitive file. Not attempted this phase. |
| `groupLoanAdvanceOwed`/`totalGroupLoanAdvancesOwed`, `groupFundAdvancesOwed`/`groupFundAdvanceAssets`, `runwaySources.ts`'s `groupFundAdvances` | `shared/utils/groupLoanMath.ts`, `netWorth.ts`, `runwaySources.ts` | Retract Phase 5E's "finish wiring this" recommendation. Remove these once the mechanic they exist to surface is gone — keeping unused, untested "dead" plumbing around after the feature it supports is retired would itself be new unnecessary complexity. |

## 6. Confirmation: ordinary Group Funds functionality is unaffected by this proposed change

Every file and function this audit flags for removal is **exclusively** about the advance/reimbursement mechanic — none of it is shared code with ordinary contribution, payout, disbursement, allocation, closure, reopening, or plain-correction logic. Specifically:
- `buildLoanRepayment`'s non-advance path, `buildContribution`, `buildLoanDisbursement`, `buildCloseGroupLoan`, `buildReopenGroupLoan`, `buildLoanAllocationChange` are untouched by any recommendation above.
- The `correct_repayment` trusted-backend mode (needed for ordinary budget-exceeding corrections) is explicitly preserved, not removed.
- `groupLoanMemberDues`/`memberDuesFor`/`allocationFor` (member dues and allocation tracking) are untouched.
- Net worth's treatment of `groupFundHeld` (the one already-compliant liability line) is untouched; only the never-wired `groupFundAdvancesOwed` asset line is affected.

No code was changed this phase to verify this — it is a structural/dependency-graph claim, confirmed by reading each flagged function's own body and callers (no flagged function is called from any non-advance code path).

## 7. Prioritized implementation plan (for a future phase — not executed now)

1. **(High) Retract Phase 5E's net-worth wiring recommendation.** Do not wire `totalGroupLoanAdvancesOwed` into net worth/runway. This is the single most important action: it prevents the wrong fix from being built next.
2. **(High) Retire the write path for the advance mechanic**: remove the "Organiser advance" field from `GroupLoanRepaymentSheet.tsx`, remove `GroupLoanAdvanceReimbursementSheet.tsx` and its "Pay back the organiser" entry point, stop accepting `advance` in `LoanRepaymentInput`/`buildLoanRepayment`, remove `buildAdvanceReimbursement`.
3. **(Medium) Retire the two advance-specific trusted-backend modes** (`repay_with_advance`, advance-aware `reverse_repayment`) and their client-side hook/service/guard, while explicitly keeping `correct_repayment` and its guard/client machinery for ordinary corrections.
4. **(Medium) Decide, separately and deliberately, whether to purge `advanced`/`advanceRepaid`/`advanceAmount`** from the type and rules once production data is confirmed to have none — this needs its own dry-run/variance-report treatment per this repo's standing data-migration rules, not a rushed pass inside this cleanup.
5. **(Low) Remove the now-fully-dead `groupFundAdvancesOwed`/`groupFundAdvanceAssets`/runway-source plumbing** once step 2–3 land, so no untested, unused "receivable" concept lingers in `netWorth.ts`/`runwaySources.ts`.

**Stopping here per instruction — audit only, no code changed, no fixes applied, nothing committed, no next phase started.**
