/**
 * Group Loan Phase 3B.1 (docs/GROUP_LOAN_PHASE_3B_1.md) — the pure core of
 * the trusted backend for the Group Loan operations whose Firestore security
 * rules were measured to exceed the emulator's rule-evaluation budget
 * (docs/GROUP_LOAN_PHASE_3A_3.md): reversing a historical repayment that
 * carried an organiser advance, and a closed-loan repayment correction.
 *
 * Phase 6A (docs/GROUP_LOAN_PHASE_6A.md) retired the organiser-advance
 * mechanic itself (Phase 5F found it created a personal lending relationship
 * the organiser should never have to carry) — `buildLoanRepayment` no longer
 * has any advance-aware code path. Phase 6B (docs/GROUP_LOAN_PHASE_6B.md)
 * removed the `repay_with_advance` request mode this module used to also
 * handle, since nothing could ever again build it a valid write. Only
 * `reverse_repayment` (kept for undoing a HISTORICAL advance-carrying
 * repayment, if one already exists from before the retirement) and
 * `correct_repayment` (unrelated to advances; corrections exceed the rule
 * budget regardless) remain.
 *
 * No Firebase import of any kind. This module only ever sees plain objects
 * the caller (a Netlify function, or a test) already read — it never reads
 * Firestore itself and never knows which SDK fetched them. That is what lets
 * it be unit-tested with plain fixtures, the same way the write builders it
 * calls already are, and reused unchanged between the Admin SDK transaction
 * and tests.
 *
 * It reuses the existing pure write builders and validators (`buildReversal`,
 * `buildLoanRepaymentCorrection`, `groupFundWritePlanToOps`,
 * `journalBalanceOpsWith`, `accountInfoFromData`) rather than recomputing any
 * financial logic — the server's "independent derivation" is calling the
 * *same* deterministic functions the client does, against whatever this
 * device/request just read, never trusting a number the client sent.
 */

import type { GroupFund, GroupFundEvent } from "../types/groupFund";
import type { GroupLoan } from "../types/groupFundLoan";
import type { MutationOp } from "../types/mutations";
import type { JournalAccountInfo } from "./journalBalanceOpsCore";
import type { FieldValueSentinels } from "./firestoreSentinels";
import {
  buildReversal,
  buildLoanRepaymentCorrection,
  groupFundWritePlanToOps,
  type GroupFundLoanWrite,
  type GroupFundWritePlan,
  type GroupFundWriteResult,
  type LoanRepaymentCorrectionInput,
} from "./groupFundWrites";
import type { GroupFundIssue } from "./groupFundModel";
import { journalBalanceOpsWith } from "./journalBalanceOpsCore";
import { todayDateKey } from "./dates";

// ---------------------------------------------------------------------------
// Request / result contracts (docs/GROUP_LOAN_PHASE_3A_4.md §7, refined here)
// ---------------------------------------------------------------------------

export type GroupLoanAdvanceOpRequest =
  | {
      mode: "reverse_repayment";
      fundId: string;
      loanId: string;
      targetEventId: string;
      date: string;
      note?: string;
      expectedLoanVersion?: number;
    }
  | {
      mode: "correct_repayment";
      fundId: string;
      loanId: string;
      targetEventId: string;
      date: string;
      replacement: LoanRepaymentCorrectionInput["replacement"];
      expectedLoanVersion?: number;
    };

/** What this request's whole batch actually needs read before it can be planned. */
export type GroupLoanAdvanceOpDocs = {
  fund: GroupFund;
  loan: GroupLoan;
  /** Only for `reverse_repayment` / `correct_repayment`. */
  targetEvent?: GroupFundEvent | null;
  /** Earlier reversals of the target, and its transfer partner if any — same shape `loadReversalContext` already builds client-side. */
  knownEvents?: readonly GroupFundEvent[];
};

export type GroupLoanAdvanceOpIssue =
  | "fund_not_found"
  | "loan_not_found"
  | "fund_mismatch"
  | "target_event_not_found"
  | "target_event_mismatch"
  | "not_an_advance_repayment"
  | "loan_version_stale"
  | GroupFundIssue;

export type GroupLoanAdvanceOpPlan = {
  /** The event id this request's idempotency hinges on — `create()`-only downstream. */
  primaryEventId: string;
  fund: GroupFundWritePlan;
  loan: GroupFundLoanWrite;
  /** `accountId`s the plan's balance legs touch; the caller reads these before writing. */
  accountIds: string[];
};

export type GroupLoanAdvanceOpPlanResult =
  | { ok: true; plan: GroupLoanAdvanceOpPlan }
  | { ok: false; issues: GroupLoanAdvanceOpIssue[] };

/**
 * Decides and builds the exact write plan for one request, from docs the
 * caller already read. Pure: given the same inputs, always the same plan.
 *
 * Deliberately narrow: `reverse_repayment` refuses to reverse a plain
 * repayment that never carried an organiser advance (that belongs on the
 * existing client path, `actions.reverse`, which already handles it fully
 * offline and must keep working there unmodified) — this mode exists only to
 * undo a HISTORICAL advance-carrying repayment (Phase 6A retired the write
 * path that created new ones; see docs/GROUP_LOAN_PHASE_6A.md,
 * GROUP_LOAN_PHASE_6B.md). `correct_repayment` is unconditional, since the
 * Phase 3A.3 budget failure for corrections is not specific to advances.
 */
export function planGroupLoanAdvanceOp(
  ctx: { uid: string; nowMs: number },
  docs: GroupLoanAdvanceOpDocs,
  request: GroupLoanAdvanceOpRequest
): GroupLoanAdvanceOpPlanResult {
  const ownership = checkOwnership(docs, request);
  if (ownership.length > 0) return { ok: false, issues: ownership };

  let result: GroupFundWriteResult;
  let primaryEventId: string;

  if (request.mode === "reverse_repayment") {
    const target = docs.targetEvent;
    if (!target) return { ok: false, issues: ["target_event_not_found"] };
    if (!target.advanceAmount || target.advanceAmount <= 0) {
      return { ok: false, issues: ["not_an_advance_repayment"] };
    }
    primaryEventId = `rev_${request.targetEventId}`;
    result = buildReversal(
      { uid: ctx.uid, nowMs: ctx.nowMs, eventId: request.targetEventId },
      docs.fund,
      { target, knownEvents: docs.knownEvents ?? [target], date: request.date, note: request.note, loan: docs.loan }
    );
  } else {
    const target = docs.targetEvent;
    if (!target) return { ok: false, issues: ["target_event_not_found"] };
    // The correction's new payout is a fresh event, minted from the request
    // the same way any other event id is — distinct from `targetEventId`,
    // the event it replaces.
    primaryEventId = correctionEventId(request);
    result = buildLoanRepaymentCorrection(
      { uid: ctx.uid, nowMs: ctx.nowMs, eventId: primaryEventId },
      docs.fund,
      docs.loan,
      { target, knownEvents: docs.knownEvents ?? [target], date: request.date, replacement: request.replacement }
    );
  }

  if (!result.ok) return { ok: false, issues: result.issues };
  if (!result.plan.loan) {
    // Can't happen for these three operations (every one of them always
    // touches the loan), but the type is optional on GroupFundWritePlan in
    // general — fail closed rather than silently skip the loan write.
    return { ok: false, issues: ["loan_not_found"] };
  }

  const accountIds = [...new Set(result.plan.balanceLegs.map((leg) => leg.accountId))];
  return {
    ok: true,
    plan: { primaryEventId, fund: result.plan, loan: result.plan.loan, accountIds },
  };
}

/** The correction's own event id. Separate from `targetEventId` (what it replaces). */
function correctionEventId(request: GroupLoanAdvanceOpRequest & { mode: "correct_repayment" }): string {
  return `fix_${request.targetEventId}`;
}

function checkOwnership(docs: GroupLoanAdvanceOpDocs, request: GroupLoanAdvanceOpRequest): GroupLoanAdvanceOpIssue[] {
  const issues: GroupLoanAdvanceOpIssue[] = [];
  if (docs.fund.id !== request.fundId) issues.push("fund_not_found");
  if (docs.loan.id !== request.loanId) issues.push("loan_not_found");
  if (docs.loan.fundId !== docs.fund.id) issues.push("fund_mismatch");
  // Both surviving modes (`reverse_repayment`, `correct_repayment`) always
  // carry a `targetEventId` and are read against a real target event.
  if (docs.targetEvent && docs.targetEvent.fundId !== docs.fund.id) issues.push("target_event_mismatch");
  if (docs.targetEvent && docs.targetEvent.loanId !== docs.loan.id) issues.push("target_event_mismatch");
  // A fast-fail concurrency hint: the caller's own last-known version against
  // what was just read, inside this same request — not a replacement for the
  // transaction's own serializability (Firestore retries a real write
  // conflict on its own), just a clearer refusal than a silent apply against
  // newer data the caller never saw.
  if (request.expectedLoanVersion !== undefined && docs.loan.version !== undefined && docs.loan.version !== request.expectedLoanVersion) {
    issues.push("loan_version_stale");
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Plan → Admin SDK ops (the create-vs-update dispatch a client write never
// needs, because `firestore.rules`'s `allow create` already gives it that
// guarantee; the Admin SDK bypasses rules entirely, so this dispatch is the
// only thing enforcing "never blindly overwrite a financial event" here).
// ---------------------------------------------------------------------------

export type AdminWriteOp =
  | { kind: "create"; path: string; data: Record<string, unknown> }
  | { kind: "update"; path: string; data: Record<string, unknown> };

/**
 * Every new `groupFundEvents`/`accountEntries` document this architecture
 * ever produces is exactly that — new, append-only, never overwritten later
 * — so both are always `create()`. `groupFunds`/`groupFundLoans` are
 * `create()` only when the underlying plan says so (never true for these
 * three operations, since none of them create a fund or a loan; handled
 * generically anyway, since nothing here assumes otherwise). `accounts` is
 * always `update()`: the balance leg's account already exists, checked by
 * the caller (`planGroupLoanAdvanceOp`'s caller) before this is built, the
 * same precondition `commitGroupFundWrite` already enforces client-side.
 */
function toAdminWriteOp(op: MutationOp): AdminWriteOp {
  const path = op.ref.path;
  const alwaysCreate = path.includes("/groupFundEvents/") || path.includes("/accountEntries/");
  if (op.op === "delete") {
    // Group Fund / Group Loan writes never delete a document. Fail loudly
    // rather than silently drop a write if that ever changes.
    throw new Error(`group loan advance ops: unexpected delete op for ${path}`);
  }
  if (alwaysCreate) return { kind: "create", path, data: op.data as Record<string, unknown> };
  if (op.op === "set") return { kind: "create", path, data: op.data as Record<string, unknown> };
  return { kind: "update", path, data: op.data as Record<string, unknown> };
}

/**
 * The exact ops to apply inside the Admin SDK transaction, reusing
 * `groupFundWritePlanToOps` (fund + events + entries + loan) and
 * `journalBalanceOpsWith` (account balances) unchanged — the same two
 * functions the client's own `commitGroupFundWrite` calls. `sentinels` is
 * `FieldValueSentinels` (shared/utils/firestoreSentinels.ts) bound to the
 * Admin SDK's `FieldValue` by the caller; tests bind it to plain fakes.
 */
export function planToAdminOps(
  uid: string,
  plan: GroupLoanAdvanceOpPlan,
  sentinels: FieldValueSentinels,
  accountInfo: ReadonlyMap<string, JournalAccountInfo>,
  today: string = todayDateKey()
): AdminWriteOp[] {
  // `plan.fund` already carries `.loan` (it is the builder's own result
  // plan); `plan.loan` is kept alongside only as a convenient top-level
  // accessor for the caller (e.g. to read the loan's new version for the
  // response), not a second copy to merge back in.
  const fundOps = groupFundWritePlanToOps(uid, plan.fund, sentinels);
  const balanceOps = journalBalanceOpsWith(sentinels, uid, plan.fund.balanceLegs, accountInfo, today);
  return [...fundOps, ...balanceOps].map(toAdminWriteOp);
}
