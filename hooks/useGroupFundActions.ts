import { useCallback } from "react";

import { friendlyErrorMessage, logError } from "@/lib/errors";
import { writeSavedMessage } from "@/lib/firestoreWrite";
import { toast } from "@/lib/toast";
import { useAuth } from "@/providers/AuthProvider";
import {
  commitGroupFundWrite,
  GroupFundInvalidError,
  loadGroupFund,
  loadGroupFundLoan,
  loadMemberMonthEvents,
  loadReversalContext,
  newGroupFundEventId,
  newGroupFundId,
  newGroupFundKey,
  newGroupFundLoanId,
} from "@/services/groupFunds/groupFundStore";
import type { GroupFund, GroupFundEvent } from "@/shared/types/groupFund";
import type { GroupLoan } from "@/shared/types/groupFundLoan";
import { memberMonthStatus, type MemberMonthStatus } from "@/shared/utils/groupFundMath";
import { groupFundIssueMessage } from "@/shared/utils/groupFundMessages";
import {
  buildAccountMove,
  buildBackfillContribution,
  buildCloseGroupLoan,
  buildContribution,
  buildCreateGroupFund,
  buildCreateGroupLoan,
  buildEditGroupFund,
  buildLoanAllocationChange,
  buildLoanDisbursement,
  buildLoanRepayment,
  buildOpening,
  buildPastPayout,
  buildPayout,
  buildPurposeTransfer,
  buildReopenGroupLoan,
  buildReversal,
  type AccountMoveInput,
  type BackfillContributionInput,
  type ContributionInput,
  type CreateGroupLoanInput,
  type GroupFundConfigInput,
  type GroupFundEditPatch,
  type GroupFundWriteContext,
  type GroupFundWriteResult,
  type LoanAllocationChangeInput,
  type LoanDisbursementInput,
  type LoanRepaymentInput,
  type OpeningInput,
  type PastPayoutInput,
  type PayoutInput,
  type PurposeTransferInput,
} from "@/shared/utils/groupFundWrites";

/**
 * Group Funds writes for the screens (SPENDLY-687). Every write:
 * - loads its fund from **Firestore** first (`loadGroupFund`), never from the
 *   list the screen shows, which may be the read-model copy (R4.3a);
 * - uses the event id the sheet minted once per submit (`newEventId`), so a
 *   retry of the same submit can't apply twice;
 * - goes out as one outbox batch (`commitGroupFundWrite`), and says
 *   "saved" or "will sync" with `writeSavedMessage`.
 * Each returns true when the write was accepted (saved or queued).
 */
export function useGroupFundActions() {
  const { user } = useAuth();
  const uid = user?.uid;

  const run = useCallback(
    async (
      scope: string,
      success: string,
      build: (ctx: GroupFundWriteContext, fund: GroupFund | null) => GroupFundWriteResult,
      fundId: string | null,
      eventId: string
    ): Promise<boolean> => {
      if (!uid) return false;
      try {
        const fund = fundId ? await loadGroupFund(uid, fundId) : null;
        if (fundId && !fund) {
          toast.error("This fund isn't here any more.");
          return false;
        }
        const outcome = await commitGroupFundWrite(uid, build({ uid, nowMs: Date.now(), eventId }, fund), scope, {
          onLateFailure: (error) => {
            logError(`groupFunds.${scope}.late`, error);
            toast.error(friendlyErrorMessage(error, "This change couldn't be saved. Please try again."));
          },
        });
        toast.success(writeSavedMessage(outcome, success));
        return true;
      } catch (error) {
        if (error instanceof GroupFundInvalidError) {
          toast.error(groupFundIssueMessage(error.issues));
          return false;
        }
        logError(`groupFunds.${scope}`, error);
        toast.error(friendlyErrorMessage(error, "This change couldn't be saved. Please try again."));
        return false;
      }
    },
    [uid]
  );

  /**
   * Group Loan Phase 4C: the ordinary (outbox) loan writes need both the
   * fund and the loan loaded fresh from Firestore (never the read-model
   * copy, same R4.3a reason `run` already loads the fund for). `run` itself
   * is untouched — this is a second, loan-aware wrapper with the same
   * commit/error-handling shape, not a replacement.
   */
  const runLoan = useCallback(
    async (
      scope: string,
      success: string,
      build: (ctx: GroupFundWriteContext, fund: GroupFund, loan: GroupLoan | null) => GroupFundWriteResult,
      fundId: string,
      loanId: string,
      eventId: string
    ): Promise<boolean> => {
      if (!uid) return false;
      try {
        const [fund, loan] = await Promise.all([loadGroupFund(uid, fundId), loadGroupFundLoan(uid, loanId)]);
        if (!fund) {
          toast.error("This fund isn't here any more.");
          return false;
        }
        const outcome = await commitGroupFundWrite(uid, build({ uid, nowMs: Date.now(), eventId }, fund, loan), scope, {
          onLateFailure: (error) => {
            logError(`groupFunds.${scope}.late`, error);
            toast.error(friendlyErrorMessage(error, "This change couldn't be saved. Please try again."));
          },
        });
        toast.success(writeSavedMessage(outcome, success));
        return true;
      } catch (error) {
        if (error instanceof GroupFundInvalidError) {
          toast.error(groupFundIssueMessage(error.issues));
          return false;
        }
        logError(`groupFunds.${scope}`, error);
        toast.error(friendlyErrorMessage(error, "This change couldn't be saved. Please try again."));
        return false;
      }
    },
    [uid]
  );

  const newEventId = useCallback(() => (uid ? newGroupFundEventId(uid) : ""), [uid]);
  const newKey = useCallback(() => (uid ? newGroupFundKey(uid) : ""), [uid]);
  const newFundId = useCallback(() => (uid ? newGroupFundId(uid) : ""), [uid]);
  const newLoanId = useCallback(() => (uid ? newGroupFundLoanId(uid) : ""), [uid]);

  const createFund = useCallback(
    (fundId: string, input: GroupFundConfigInput) =>
      run("create", "Group fund created", (ctx) => buildCreateGroupFund(ctx, fundId, input), null, fundId),
    [run]
  );
  const editFund = useCallback(
    (fundId: string, patch: GroupFundEditPatch, success = "Group fund updated") =>
      run("edit", success, (ctx, fund) => buildEditGroupFund(ctx, fund!, patch), fundId, newEventId()),
    [run, newEventId]
  );
  const addContribution = useCallback(
    (fundId: string, eventId: string, input: ContributionInput) =>
      run("contribution", "Contribution recorded", (ctx, fund) => buildContribution(ctx, fund!, input), fundId, eventId),
    [run]
  );
  const recordPayout = useCallback(
    (fundId: string, eventId: string, input: PayoutInput) =>
      run("payout", "Payout recorded", (ctx, fund) => buildPayout(ctx, fund!, input), fundId, eventId),
    [run]
  );
  const recordOpening = useCallback(
    (fundId: string, eventId: string, input: OpeningInput) =>
      run("opening", "Opening balance recorded", (ctx, fund) => buildOpening(ctx, fund!, input), fundId, eventId),
    [run]
  );
  const movePurpose = useCallback(
    (fundId: string, eventId: string, input: PurposeTransferInput) =>
      run("transfer", "Moved between purposes", (ctx, fund) => buildPurposeTransfer(ctx, fund!, input), fundId, eventId),
    [run]
  );
  const moveAccount = useCallback(
    (fundId: string, eventId: string, input: AccountMoveInput) =>
      run("accountMove", "Moved between accounts", (ctx, fund) => buildAccountMove(ctx, fund!, input), fundId, eventId),
    [run]
  );

  const recordPastPayout = useCallback(
    (fundId: string, eventId: string, input: PastPayoutInput) =>
      run("pastPayout", "Past payout recorded", (ctx, fund) => buildPastPayout(ctx, fund!, input), fundId, eventId),
    [run]
  );

  /**
   * Group Loan Phase 4C. `input.loanId` is the id to create — minted once
   * (`newLoanId()`) and reused on retry, exactly like `createFund`'s own
   * `fundId`: the loan's own id is its idempotency key, so no separate event
   * id is passed. `buildCreateGroupLoan` itself refuses when the fund
   * already has an `activeLoanId` (`loan_active_exists`) — not re-checked
   * here, since that would duplicate a financial/state validation the
   * builder already owns.
   */
  const createLoan = useCallback(
    (fundId: string, input: CreateGroupLoanInput) =>
      run("createLoan", "Loan set up", (ctx, fund) => buildCreateGroupLoan(ctx, fund!, input), fundId, input.loanId),
    [run]
  );

  /**
   * A member's loan dues: an ordinary `contribution` on the loan's repayment
   * purpose, but `buildContribution` only accepts one for that purpose when
   * the input names the loan (`loanId`) and the loan itself is passed in
   * (`loanDuesIssues`: the month must be on the schedule and the member in
   * that month's allocation). Plain `addContribution` passes neither, so
   * the Loan screen's "Member dues" rows were refused with `loan_required`
   * on every submit (docs/GROUP_LOAN_E2E_BUGS.md B3). Same outbox path and
   * event id rules as `addContribution`; the fund and loan are loaded fresh
   * from Firestore (R4.3a).
   */
  const recordLoanDues = useCallback(
    (fundId: string, loanId: string, eventId: string, input: Omit<ContributionInput, "loanId">) =>
      runLoan("loanDues", "Contribution recorded", (ctx, fund, loan) => buildContribution(ctx, fund, { ...input, loanId }, loan), fundId, loanId, eventId),
    [runLoan]
  );

  /**
   * Group Loan Phase 4C: the bank's actual disbursement (once per loan;
   * `buildLoanDisbursement` itself refuses a second one — `loan_already_disbursed`
   * — and refuses a loan that isn't this fund's active one — `activeLoanIssues`).
   */
  const disburseLoan = useCallback(
    (fundId: string, loanId: string, eventId: string, input: LoanDisbursementInput) =>
      runLoan("disburseLoan", "Disbursement recorded", (ctx, fund, loan) => buildLoanDisbursement(ctx, fund, loan, input), fundId, loanId, eventId),
    [runLoan]
  );

  /**
   * Group Loan Phase 4C: an ordinary bank repayment. Phase 6A
   * (docs/GROUP_LOAN_PHASE_6A.md) retired the organiser-advance mechanic
   * `LoanRepaymentInput` used to also carry — a repayment can no longer be
   * recorded for more than the group's own held money actually covers. A
   * correction on a closed loan still goes through the trusted backend
   * (`useGroupLoanAdvanceActions.correctRepayment`, Phase 3B.1-3B.3), since
   * that budget failure isn't specific to advances; a plain reversal goes
   * through `actions.reverse`, never this action.
   */
  const recordLoanRepayment = useCallback(
    (fundId: string, loanId: string, eventId: string, input: LoanRepaymentInput) =>
      runLoan("loanRepayment", "Repayment recorded", (ctx, fund, loan) => buildLoanRepayment(ctx, fund, loan, input), fundId, loanId, eventId),
    [runLoan]
  );

  /**
   * Group Loan Phase 4I: appends an approved, effective-dated allocation
   * change (who shares the loan from a future month on). The event id is
   * minted the same way as every other call here even though
   * `buildLoanAllocationChange` itself writes no event document for this —
   * idempotency for this specific write comes from the loan's own literal
   * `version` check (a stale retry is rejected, not re-applied), not from
   * event-id reuse. `input.approved` must already be `true` by the time this
   * is called — the UI's own explicit confirmation step sets it, never a
   * default.
   */
  const changeLoanAllocation = useCallback(
    (fundId: string, loanId: string, eventId: string, input: LoanAllocationChangeInput) =>
      runLoan("changeLoanAllocation", "Allocation updated", (ctx, fund, loan) => buildLoanAllocationChange(ctx, fund, loan, input), fundId, loanId, eventId),
    [runLoan]
  );

  /**
   * Group Loan Phase 5B: closes a fully-repaid loan. `buildCloseGroupLoan`
   * itself refuses unless `|loan.totals.outstanding| <= 0.005`
   * (`loan_outstanding`) — not re-checked here, same reason every other
   * builder-owned financial gate here is left to the builder. Like
   * `changeLoanAllocation`, this write touches no event document; its
   * idempotency is the loan's own `version` expectation.
   */
  const closeLoan = useCallback(
    (fundId: string, loanId: string, eventId: string) =>
      runLoan("closeLoan", "Loan closed", (ctx, fund, loan) => buildCloseGroupLoan(ctx, fund, loan), fundId, loanId, eventId),
    [runLoan]
  );

  /**
   * Group Loan Phase 5B: reopens a closed loan for a correction that changes
   * its principal. `input.reason` must already be a non-empty, ≤500-char
   * string and `input.approved` must already be `true` by the time this is
   * called — `buildReopenGroupLoan` itself refuses otherwise
   * (`reason_required`/`approval_required`), and its own confirmation step
   * (the UI's reopen sheet) is what actually sets `approved: true`, never a
   * default here.
   */
  const reopenLoan = useCallback(
    (fundId: string, loanId: string, eventId: string, input: { approved: boolean; reason: string }) =>
      runLoan("reopenLoan", "Loan reopened", (ctx, fund, loan) => buildReopenGroupLoan(ctx, fund, loan, input), fundId, loanId, eventId),
    [runLoan]
  );

  /**
   * SPENDLY-700: record past months by hand, one member at a time (each is
   * its own batch with a fixed id, so nothing can be recorded twice). Rows
   * already recorded are skipped. Stops at the first failure and says how
   * many were saved, so the user can fix it and press Save again.
   */
  const recordBackfill = useCallback(
    async (fundId: string, rows: BackfillContributionInput[], monthLabel: string): Promise<boolean> => {
      if (!uid || rows.length === 0) return false;
      let saved = 0;
      let queued = false;
      for (const row of rows) {
        try {
          const fund = await loadGroupFund(uid, fundId);
          if (!fund) {
            toast.error("This fund isn't here any more.");
            return false;
          }
          const outcome = await commitGroupFundWrite(
            uid,
            buildBackfillContribution({ uid, nowMs: Date.now(), eventId: "" }, fund, row),
            "backfill",
            {
              onLateFailure: (error) => {
                logError("groupFunds.backfill.late", error);
                toast.error(friendlyErrorMessage(error, "A past payment couldn't be saved. Please try again."));
              },
            }
          );
          if (outcome !== "acked") queued = true;
          saved += 1;
        } catch (error) {
          const message =
            error instanceof GroupFundInvalidError
              ? groupFundIssueMessage(error.issues)
              : friendlyErrorMessage(error, "A past payment couldn't be saved.");
          if (!(error instanceof GroupFundInvalidError)) logError("groupFunds.backfill", error);
          toast.error(saved > 0 ? `Saved ${saved} of ${rows.length}. ${message}` : message);
          return false;
        }
      }
      const what = `${saved} past payment${saved === 1 ? "" : "s"} for ${monthLabel}`;
      toast.success(queued ? `Recorded ${what}. It will sync when you're online.` : `Recorded ${what}.`);
      return true;
    },
    [uid]
  );

  /** Undo one entry. Earlier corrections and a transfer's other half are read fresh first. */
  const reverse = useCallback(
    async (fundId: string, target: GroupFundEvent, date: string, note?: string): Promise<boolean> => {
      if (!uid) return false;
      let knownEvents: GroupFundEvent[];
      try {
        knownEvents = await loadReversalContext(uid, target);
      } catch (error) {
        logError("groupFunds.reverse.context", error);
        toast.error(friendlyErrorMessage(error, "Couldn't check this entry. Please try again."));
        return false;
      }
      // Derived ids (rev_<id>): a second attempt from any device is refused, never doubled.
      // A loan event (a bank repayment, a disbursement) moves the loan's totals
      // back too, so `buildReversal` needs the loan itself; without it the undo
      // was refused with `loan_unknown` (docs/GROUP_LOAN_E2E_BUGS.md B6).
      if (target.loanId) {
        return runLoan(
          "reverse",
          "Entry undone",
          (ctx, fund, loan) => buildReversal(ctx, fund, { target, knownEvents, date, note, loan }),
          fundId,
          target.loanId,
          newEventId()
        );
      }
      return run(
        "reverse",
        "Entry undone",
        (ctx, fund) => buildReversal(ctx, fund!, { target, knownEvents, date, note }),
        fundId,
        newEventId()
      );
    },
    [uid, run, runLoan, newEventId]
  );

  /** What a member has already paid toward a purpose for a month, or null if it can't be checked. */
  const checkMemberMonth = useCallback(
    async (fund: GroupFund, memberId: string, purposeId: string, period: string): Promise<MemberMonthStatus | null> => {
      if (!uid) return null;
      try {
        const events = await loadMemberMonthEvents(uid, fund.id, memberId, period);
        return memberMonthStatus(fund, events, memberId, purposeId, period);
      } catch (error) {
        logError("groupFunds.checkMemberMonth", error);
        return null;
      }
    },
    [uid]
  );

  return {
    checkMemberMonth,
    newEventId,
    newKey,
    newFundId,
    newLoanId,
    createFund,
    editFund,
    addContribution,
    recordPayout,
    recordOpening,
    movePurpose,
    moveAccount,
    recordPastPayout,
    recordBackfill,
    reverse,
    createLoan,
    recordLoanDues,
    disburseLoan,
    recordLoanRepayment,
    changeLoanAllocation,
    closeLoan,
    reopenLoan,
  };
}
