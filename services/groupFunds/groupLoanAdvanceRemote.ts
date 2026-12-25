/**
 * Group Loan Phase 3B.2 (docs/GROUP_LOAN_PHASE_3B_2.md) — the client side of
 * the trusted backend built in Phase 3B.1
 * (`netlify/functions/group-loan-advance-ops.ts`,
 * `shared/utils/groupLoanAdvanceOpsCore.ts`).
 *
 * Modeled directly on `services/ganesh/ganeshDrawClient.ts`: the client only
 * asks. It cannot choose the numbers or write the result — the operations
 * this calls are refused by `firestore.rules` for every other caller
 * (docs/GROUP_LOAN_PHASE_3A_3.md), so a tampered build gets a refusal from
 * the server, never a false "saved". Phase 6B (docs/GROUP_LOAN_PHASE_6B.md)
 * removed the third operation this used to also send, `repay_with_advance` —
 * Phase 6A had already retired the organiser-advance mechanic it served.
 *
 * Online-only, same as the draw: no offline queue, no retry loop. A request
 * either reaches the server and gets an answer, or it fails immediately with
 * a message the caller surfaces as-is. This is deliberate, not a gap — see
 * the module comment on `ganeshDrawClient.ts` and
 * `docs/GROUP_LOAN_PHASE_3A_4.md`'s "Offline and retry behaviour" section.
 *
 * The endpoint is disabled in production until Phase 3B.3 verifies the
 * Supabase dual-write (`GROUP_LOAN_ADVANCE_OPS_ENABLED` unset). Its 503 is
 * handled here like any other expected response, not a crash.
 */

import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import { getPublicAppOrigin } from "@/shared/utils/paymentRequestUrl";
import type { GroupFund } from "@/shared/types/groupFund";
import type { GroupLoan } from "@/shared/types/groupFundLoan";
import type { GroupLoanAdvanceOpIssue, GroupLoanAdvanceOpRequest } from "@/shared/utils/groupLoanAdvanceOpsCore";
import { groupFundIssueMessage } from "@/shared/utils/groupFundMessages";
import type { GroupFundIssue } from "@/shared/utils/groupFundModel";

export function groupLoanAdvanceOpsUrl(origin: string): string {
  const base = origin.replace(/\/$/, "");
  return base ? `${base}/.netlify/functions/group-loan-advance-ops` : "";
}

export type GroupLoanAdvanceOpSuccess = {
  ok: true;
  /** True when this exact request (same minted id) already landed on an earlier attempt — not a failure, nothing was applied twice. */
  alreadyApplied: boolean;
  primaryEventId: string;
  fund: GroupFund | null;
  loan: GroupLoan | null;
};

export type GroupLoanAdvanceOpFailure = {
  ok: false;
  /** `"network"` covers a timeout, an abort, or the fetch itself throwing. Every other value is the server's own HTTP status. */
  status: number | "network";
  /** Already a user-facing sentence — call sites show it as-is, same as `ganeshDrawClient.ts`'s own error. */
  message: string;
  issues?: GroupLoanAdvanceOpIssue[];
};

export type GroupLoanAdvanceOpResponse = GroupLoanAdvanceOpSuccess | GroupLoanAdvanceOpFailure;

/** Messages for the codes specific to this endpoint; every other code already has one in `groupFundMessages.ts`. */
const OWN_ISSUE_TEXT: Partial<Record<GroupLoanAdvanceOpIssue, string>> = {
  fund_not_found: "This fund isn't here any more.",
  loan_not_found: "This loan isn't here any more.",
  fund_mismatch: "This loan doesn't belong to this fund.",
  target_event_not_found: "That entry isn't here any more.",
  target_event_mismatch: "That entry doesn't belong to this fund or loan.",
  not_an_advance_repayment: "That repayment didn't include an organiser advance.",
  loan_version_stale: "This loan changed elsewhere. Please check it and try again.",
};

function issueMessage(issues: readonly GroupLoanAdvanceOpIssue[]): string {
  const first = issues[0];
  if (!first) return "Something went wrong. Please try again.";
  const own = OWN_ISSUE_TEXT[first];
  if (own) return own;
  // Falls through to the shared Group Fund issue text for anything the
  // underlying write builders themselves refused (exceeds_held, and so on).
  return groupFundIssueMessage([first as GroupFundIssue]);
}

async function requestIdToken(): Promise<string | null> {
  const { getFirebaseAuth } = await import("@/lib/firebase");
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

/**
 * Posts one of the three trusted operations. Never throws: every outcome,
 * including a network failure, a timeout, a missing sign-in, or the endpoint
 * being disabled (503), comes back as a typed `GroupLoanAdvanceOpResponse`
 * the caller can show directly.
 */
export async function requestGroupLoanAdvanceOp(request: GroupLoanAdvanceOpRequest): Promise<GroupLoanAdvanceOpResponse> {
  const url = groupLoanAdvanceOpsUrl(getPublicAppOrigin());
  if (!url) {
    return { ok: false, status: "network", message: "Can't reach the server right now. Check your connection and try again." };
  }

  const idToken = await requestIdToken();
  if (!idToken) {
    return { ok: false, status: 401, message: "Sign in again, then try once more." };
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch {
    // Covers a timeout (fetchWithTimeout's own AbortController), a dropped
    // connection, or any other fetch-level failure — never a thrown error
    // the caller has to catch separately.
    return { ok: false, status: "network", message: "Can't reach the server right now. Check your connection and try again." };
  }

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    alreadyApplied?: boolean;
    primaryEventId?: string;
    fund?: GroupFund | null;
    loan?: GroupLoan | null;
    issues?: GroupLoanAdvanceOpIssue[];
    error?: string;
  };

  if (response.status === 503) {
    return { ok: false, status: 503, message: "This isn't available yet. Please use the usual way to record this." };
  }
  if (response.status === 401) {
    return { ok: false, status: 401, message: "Sign in again, then try once more." };
  }
  if (!response.ok) {
    if (Array.isArray(payload.issues) && payload.issues.length > 0) {
      return { ok: false, status: response.status, message: issueMessage(payload.issues), issues: payload.issues };
    }
    return { ok: false, status: response.status, message: payload.error || "Could not record this. Please try again." };
  }

  return {
    ok: true,
    alreadyApplied: payload.alreadyApplied === true,
    primaryEventId: payload.primaryEventId ?? "",
    fund: payload.fund ?? null,
    loan: payload.loan ?? null,
  };
}
