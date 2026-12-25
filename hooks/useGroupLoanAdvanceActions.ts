import { useCallback, useRef } from "react";

import { logError } from "@/lib/errors";
import { toast } from "@/lib/toast";
import { useAuth } from "@/providers/AuthProvider";
import { useNetwork } from "@/providers/NetworkProvider";
import {
  requestGroupLoanAdvanceOp,
  type GroupLoanAdvanceOpResponse,
} from "@/services/groupFunds/groupLoanAdvanceRemote";
import { guardGroupLoanAdvanceOp, requestKeyOf } from "@/shared/utils/groupLoanAdvanceGuard";
import type { GroupLoanAdvanceOpRequest } from "@/shared/utils/groupLoanAdvanceOpsCore";
import type { LoanRepaymentCorrectionInput } from "@/shared/utils/groupFundWrites";

/**
 * Group Loan Phase 3B.2 (docs/GROUP_LOAN_PHASE_3B_2.md) — the two surviving
 * operations the trusted backend (Phase 3B.1) handles, wired the same shape
 * as `useGroupFundActions`'s own actions, but online-only: no outbox, no
 * offline queue, and the caller mints the event id once and reuses it on
 * every retry (never a fresh one), exactly like every other Group Fund
 * write here. The guard logic itself (sign-in, offline, duplicate submit) is
 * `shared/utils/groupLoanAdvanceGuard.ts`, tested on its own.
 *
 * Phase 6B (docs/GROUP_LOAN_PHASE_6B.md) removed the third operation,
 * `repayWithAdvance` — Phase 6A retired the organiser-advance mechanic it
 * served, so it could never again produce a write different from an
 * ordinary repayment. `reverseAdvanceRepayment` is kept only for undoing a
 * HISTORICAL advance-carrying repayment, if one already exists from before
 * the retirement; `correctRepayment` is unrelated to advances and unaffected.
 *
 * `GROUP_LOAN_ADVANCE_OPS_ENABLED` is unset in production (Phase 3B.1's own
 * disable switch), so every call here currently gets a 503 from the server —
 * handled like any other expected response, not a crash. These actions stay
 * unavailable to real users until Phase 3B.3 is approved.
 */
export function useGroupLoanAdvanceActions() {
  const { user } = useAuth();
  const uid = user?.uid;
  const { isOnline } = useNetwork();
  // Keyed by the request's own idempotency id, not a boolean: two different
  // operations can be in flight at once, but the same one twice is refused.
  const inFlight = useRef<Set<string>>(new Set());

  const run = useCallback(
    async (request: GroupLoanAdvanceOpRequest, successMessage: string): Promise<GroupLoanAdvanceOpResponse> => {
      const guard = guardGroupLoanAdvanceOp({ uid, isOnline, inFlight: inFlight.current }, request);
      if (!guard.ok) return guard;

      const key = requestKeyOf(request);
      inFlight.current.add(key);
      try {
        const result = await requestGroupLoanAdvanceOp(request);
        if (result.ok) {
          // `alreadyApplied` means an earlier attempt already landed — still
          // a success, never applied twice, so the user sees the same "done"
          // outcome either way.
          toast.success(successMessage);
        } else {
          logError(`groupLoanAdvanceOps.${request.mode}`, new Error(`${result.status}: ${result.message}`));
          toast.error(result.message);
        }
        return result;
      } finally {
        inFlight.current.delete(key);
      }
    },
    [uid, isOnline]
  );

  const reverseAdvanceRepayment = useCallback(
    (fundId: string, loanId: string, targetEventId: string, date: string, note?: string, expectedLoanVersion?: number) =>
      run({ mode: "reverse_repayment", fundId, loanId, targetEventId, date, note, expectedLoanVersion }, "Entry undone"),
    [run]
  );

  const correctRepayment = useCallback(
    (
      fundId: string,
      loanId: string,
      targetEventId: string,
      date: string,
      replacement: LoanRepaymentCorrectionInput["replacement"],
      expectedLoanVersion?: number
    ) =>
      run(
        { mode: "correct_repayment", fundId, loanId, targetEventId, date, replacement, expectedLoanVersion },
        "Repayment corrected"
      ),
    [run]
  );

  return { reverseAdvanceRepayment, correctRepayment };
}
