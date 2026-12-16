/**
 * Group Loan data contract (Phase 1, docs/GROUP_LOAN_PHASE_1.md).
 *
 * A group loan sits inside a Group Fund (epic SPENDLY-678). The group borrows
 * from a bank; members pay equal monthly dues into the fund (ordinary
 * `contribution` events on the loan's purpose) and the user records each
 * actual bank repayment by hand (a `payout` on that purpose carrying the
 * principal / interest split). Optional thrift / savings is a separate
 * purpose and never reduces the loan.
 *
 * Phase 1 is types and pure maths only: nothing here is persisted yet.
 *
 * Invariants:
 *   - `schedule` is the projection frozen at creation (`calcVersion` pins the
 *     rounding rules). It is never rewritten and never treated as paid.
 *   - Actual repayments come only from events; `totals` must equal
 *     `rebuildGroupLoanTotals(events)`.
 *   - `allocations` is append-only and effective-dated, so a membership
 *     change never rewrites an earlier month's dues.
 *   - Equal allocation is a calculation convention, not legal liability.
 */

import type { GroupFundEvent } from "./groupFund";

/** Persisted ids — append only, never rename. */
export const GROUP_LOAN_MODES = [
  /** Principal entered per member; total = per member × participants. */
  "per_member",
  /** Principal entered for the whole group. */
  "total",
] as const;
export type GroupLoanMode = (typeof GROUP_LOAN_MODES)[number];

/** Persisted ids — append only, never rename. One `active` loan per fund. */
export const GROUP_LOAN_STATUSES = ["active", "closed"] as const;
export type GroupLoanStatus = (typeof GROUP_LOAN_STATUSES)[number];

/** Persisted ids — append only, never rename. Release 1 supports one method. */
export const GROUP_LOAN_METHODS = ["reducing_monthly"] as const;
export type GroupLoanMethod = (typeof GROUP_LOAN_METHODS)[number];

/**
 * The rounding rules that produced a stored schedule. Bump only with a new,
 * separately tested code path; a stored schedule keeps the version it was
 * built with.
 */
export const GROUP_LOAN_CALC_VERSION = 1;

export const GROUP_LOAN_SCHEMA_VERSION = 1;

export const GROUP_LOAN_LIMITS = {
  /** Mirrors the Group Fund amount bound (0 < v < 1e9). */
  maxAmount: 999_999_999,
  maxTenureMonths: 120,
  /**
   * Annual percentage rate, inclusive. Rounding the EMI to the paisa leaves an
   * error that compounds to ≈ 0.005·((1+r)^n − 1)/r in the last row: about ₹6
   * at 36 % over 120 months, but ₹900+ at 100 %. 36 % keeps the final row's
   * difference a true rounding residue (docs/GROUP_LOAN_PHASE_1.md).
   */
  maxAnnualRatePct: 36,
  /** At most four decimals of a percent, e.g. 12.3456. */
  ratePrecisionDecimals: 4,
  /** Mirrors GROUP_FUND_LIMITS.maxMembers. */
  maxParticipants: 200,
  /** Effective-dated allocation versions kept on one loan. */
  maxAllocations: 50,
  allocationNoteMax: 500,
  /** Phase 2.2: a reopen reason. */
  reopenReasonMax: 500,
} as const;

/** What the user enters to set up a loan. */
export interface GroupLoanTermsInput {
  mode: GroupLoanMode;
  /** `per_member` mode: sanctioned principal for each participating member. */
  principalPerMember?: number;
  /** `total` mode: sanctioned principal for the whole group. */
  groupPrincipal?: number;
  /**
   * Phase 2.2: the principal the schedule, EMI, outstanding, repayment checks
   * and closure all run on, chosen explicitly by the organiser (e.g. what the
   * bank actually disbursed). 0 < value ≤ sanctioned principal. Never derived
   * from the disbursement and never assumed equal to the sanctioned amount.
   */
  interestBearingPrincipal: number;
  /** Members sharing the loan (the first allocation). */
  participantCount: number;
  annualRatePct: number;
  tenureMonths: number;
  /** YYYY-MM of the first installment, chosen explicitly by the user. */
  firstPeriod: string;
}

/** One projected installment. Projection only — never evidence of payment. */
export interface GroupLoanScheduleRow {
  /** 1-based installment number. */
  installment: number;
  /** YYYY-MM this installment is due in. */
  period: string;
  /** Principal outstanding before this installment. */
  opening: number;
  interest: number;
  principal: number;
  /** interest + principal. */
  payment: number;
  /** Principal outstanding after this installment. */
  closing: number;
}

/**
 * Who shares the loan from `effectivePeriod` on. Each entry is an explicit,
 * approved admin decision; entries are never edited or removed.
 */
export interface GroupLoanAllocation {
  /** YYYY-MM from which this allocation applies (inclusive). */
  effectivePeriod: string;
  /** Group Fund member ids sharing each installment equally. */
  memberIds: string[];
  /** Optional thrift / savings per member per month. Separate money; never reduces principal. */
  savingsPerMember?: number;
  approvedAtMs: number;
  /** uid of the admin who approved it. */
  approvedBy: string;
  note?: string;
}

/** Stored running totals, built only from actual repayment events. */
export interface GroupLoanTotals {
  principalRepaid: number;
  interestPaid: number;
  /** interestBearingPrincipal − principalRepaid. */
  outstanding: number;
  /**
   * Phase 2.2 (was `disbursed` in 2.1): the actual amount the bank paid out,
   * from the disbursement event (≤ sanctionedPrincipal). Missing = nothing
   * recorded. Never changes `interestBearingPrincipal`.
   */
  disbursedPrincipal?: number;
  /** Phase 2.1: organiser advances put toward repayments. */
  advanced?: number;
  /** Phase 2.1: advances the group has paid back. advanced − advanceRepaid is still owed to the organiser. */
  advanceRepaid?: number;
}

export interface GroupLoan {
  id: string;
  fundId: string;
  /** Shown to the user; also the repayment purpose's name. */
  name: string;
  schemaVersion?: number;
  /** The Group Fund purpose that collects dues and pays the bank. */
  purposeId: string;
  /** Optional separate Group Fund purpose for thrift / savings. */
  savingsPurposeId?: string;
  /** Phase 2.1: the purpose the bank's disbursement goes into. */
  proceedsPurposeId?: string;
  status: GroupLoanStatus;
  mode: GroupLoanMode;
  principalPerMember?: number;
  /**
   * Phase 2.2 — three distinct principals:
   *   sanctionedPrincipal      what the bank approved (per member × participants, or the group total)
   *   totals.disbursedPrincipal what actually arrived (the disbursement event)
   *   interestBearingPrincipal  what the schedule and outstanding run on (chosen explicitly)
   * Fixed at creation: no ordinary edit changes them (see docs/GROUP_LOAN_PHASE_2_2.md).
   */
  sanctionedPrincipal: number;
  interestBearingPrincipal: number;
  annualRatePct: number;
  tenureMonths: number;
  firstPeriod: string;
  method: GroupLoanMethod;
  calcVersion: number;
  /** Projected regular installment for the whole group (the last row may differ). */
  installment: number;
  schedule: GroupLoanScheduleRow[];
  allocations: GroupLoanAllocation[];
  totals: GroupLoanTotals;
  lastEventId?: string;
  version?: number;
  createdAtMs?: number;
  closedAtMs?: number;
  /** Phase 2.1: set when a closed loan was explicitly reopened for a correction (the latest reopen). */
  reopenedAtMs?: number;
  /** Phase 2.2: every reopen, oldest first, with its reason. Append-only. */
  reopenHistory?: GroupLoanReopenRecord[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** Phase 2.2: one explicit, approved reopen of a closed loan. */
export interface GroupLoanReopenRecord {
  atMs: number;
  /** uid of the user who approved it. */
  by: string;
  /** Why it was reopened (trimmed, non-empty). */
  reason: string;
}

/**
 * Loan fields an actual bank repayment (a Group Fund `payout`) and its
 * reversal carry. Phase 1 only reads them; adding them to `GroupFundEvent`
 * and the rules is Phase 2.
 */
export interface GroupLoanRepaymentFields {
  loanId?: string;
  principalPart?: number;
  interestPart?: number;
  /**
   * Phase 3A.3: how much of `amount` the organiser paid from their own money,
   * folded into the repayment event itself (no separate `organiser_advance`
   * event). Missing or 0 = no advance on this repayment.
   */
  advanceAmount?: number;
}

/** The parts of a Group Fund event the loan maths reads. */
export type GroupLoanEventLike = Pick<GroupFundEvent, "id" | "kind" | "amount" | "date"> &
  Partial<Pick<GroupFundEvent, "period" | "reversalOf" | "reversedKind">> &
  GroupLoanRepaymentFields;

/** An actual repayment split, entered or confirmed by the user. */
export interface GroupLoanRepaymentSplit {
  amount: number;
  principalPart: number;
  interestPart: number;
}
