/**
 * Group Loan Phase 3B.2 (docs/GROUP_LOAN_PHASE_3B_2.md) — the client-side
 * guard for the two surviving trusted operations (Phase 6B,
 * docs/GROUP_LOAN_PHASE_6B.md, removed the third, `repay_with_advance`),
 * pulled out of `hooks/useGroupLoanAdvanceActions.ts` so it can be
 * unit-tested without a React rendering harness (none exists in this
 * project for hooks; every other hook here relies on manual QA instead, per
 * `docs/AGENT_WORKFLOW.md`).
 *
 * Pure: no React, no network, no Firebase. Decides, before any request is
 * ever sent, whether this call should even be attempted.
 */

import type { GroupLoanAdvanceOpRequest } from "./groupLoanAdvanceOpsCore";

export type GroupLoanAdvanceGuardState = {
  uid: string | null | undefined;
  isOnline: boolean;
  /** Idempotency keys (see `requestKeyOf`) of requests already in flight. */
  inFlight: ReadonlySet<string>;
};

export type GroupLoanAdvanceGuardResult =
  | { ok: true }
  | { ok: false; status: number | "network"; message: string };

/** The id this request's idempotency and in-flight de-duplication hinge on. */
export function requestKeyOf(request: GroupLoanAdvanceOpRequest): string {
  return request.targetEventId;
}

/**
 * Not signed in, offline, or a duplicate submission of the very same
 * request already in flight — in that order, since there is no point
 * reporting "already submitting" for a request that would have been refused
 * anyway.
 */
export function guardGroupLoanAdvanceOp(
  state: GroupLoanAdvanceGuardState,
  request: GroupLoanAdvanceOpRequest
): GroupLoanAdvanceGuardResult {
  if (!state.uid) return { ok: false, status: 401, message: "Sign in first." };
  // Fails immediately, before ever attempting the network call — this is an
  // online-only operation by design (docs/GROUP_LOAN_PHASE_3A_4.md "Offline
  // and retry behaviour"), not queued for later like an ordinary Group Fund
  // write.
  if (!state.isOnline) {
    return { ok: false, status: "network", message: "You're offline. Connect to the internet and try again." };
  }
  if (state.inFlight.has(requestKeyOf(request))) {
    return { ok: false, status: 409, message: "Already submitting this. Please wait." };
  }
  return { ok: true };
}
