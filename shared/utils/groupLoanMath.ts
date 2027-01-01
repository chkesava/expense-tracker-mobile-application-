/**
 * Group Loan calculation engine (Phase 1, docs/GROUP_LOAN_PHASE_1.md).
 * Pure: no React Native, no Firestore.
 *
 * - Principal (per member × participants, or the group total).
 * - Monthly reducing-balance projection, frozen by `GROUP_LOAN_CALC_VERSION`.
 * - Equal per-member dues, exact to the paisa, remainder by sorted member id.
 * - Effective-dated allocations (append-only; never rewrite an earlier month).
 * - Actual repayments: split validation, totals rebuild and reconciliation.
 *
 * Money is handled in whole paise inside every loop and sum, so totals add
 * up exactly; rupee values are produced with `roundMoney` / `paise / 100`.
 *
 * The projection mirrors `simulateWhatIfLoan` (whatIfLoan.ts) but is kept
 * separate on purpose: a stored schedule is pinned to its `calcVersion`, so a
 * change to What-If must never move it (and vice versa).
 */

import {
  GROUP_LOAN_CALC_VERSION,
  GROUP_LOAN_LIMITS,
  GROUP_LOAN_MODES,
  type GroupLoan,
  type GroupLoanAllocation,
  type GroupLoanEventLike,
  type GroupLoanMode,
  type GroupLoanRepaymentSplit,
  type GroupLoanScheduleRow,
  type GroupLoanTermsInput,
  type GroupLoanTotals,
} from "../types/groupFundLoan";
import type { GroupFund, GroupFundEvent } from "../types/groupFund";
import { isValidMonthKey, shiftMonthKey } from "./dates";
import { validatePositiveAmount } from "./goalModel";
import { memberMonthStatus, type GroupFundDifference, type MemberMonthState } from "./groupFundMath";
import { isSafeKey } from "./groupFundModel";
import { roundMoney } from "./money";

export type GroupLoanIssue =
  | "mode_invalid"
  | "principal_invalid"
  | "principal_not_positive"
  | "principal_too_large"
  | "principal_too_precise"
  /** Less than ₹1 of principal per installment: the projection would pay off early. */
  | "principal_too_small"
  | "participants_invalid"
  | "participants_mismatch"
  | "rate_invalid"
  | "tenure_invalid"
  | "period_invalid"
  | "amount_invalid"
  | "amount_not_positive"
  | "amount_too_large"
  | "amount_too_precise"
  | "members_required"
  | "member_invalid"
  | "member_duplicate"
  | "too_many_members"
  | "savings_invalid"
  | "approval_required"
  | "note_too_long"
  | "loan_closed"
  /** The first allocation must start in the loan's first installment month. */
  | "allocation_must_start_loan"
  | "allocation_after_loan"
  /** Append-only: a new allocation must start after the latest one. */
  | "allocation_not_after_previous"
  /** A change can't start before the current month (it would rewrite a past month). */
  | "allocation_retroactive"
  | "too_many_allocations"
  | "allocation_unchanged"
  | "split_invalid"
  | "split_mismatch"
  | "exceeds_outstanding"
  /** Phase 2.2: the interest-bearing principal must be a valid positive amount. */
  | "interest_bearing_invalid"
  /** Phase 2.2: the interest-bearing principal can't exceed the sanctioned principal. */
  | "interest_bearing_exceeds_sanctioned"
  /** The target installment doesn't even cover a month's interest, or would take
   * longer than the maximum tenure to pay off — it can never amortize, or not
   * within the limit. */
  | "installment_too_small";

type Result<T> = ({ ok: true } & T) | { ok: false; issues: GroupLoanIssue[] };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const toPaise = (rupees: number) => Math.round(roundMoney(rupees) * 100);
const fromPaise = (paise: number) => paise / 100;

/** A money issue from the shared validator, renamed with `prefix`. */
function amountIssues(value: unknown, prefix: "principal" | "amount"): GroupLoanIssue[] {
  return validatePositiveAmount(value).map((issue) => issue.replace(/^amount/, prefix) as GroupLoanIssue);
}

function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
}

/** Finite, ≥ 0, at most two decimals. */
function isNonNegativeMoney(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && hasAtMostTwoDecimals(value);
}

export function isGroupLoanMode(value: unknown): value is GroupLoanMode {
  return typeof value === "string" && (GROUP_LOAN_MODES as readonly string[]).includes(value);
}

export function validateAnnualRate(rate: unknown): GroupLoanIssue[] {
  if (typeof rate !== "number" || !Number.isFinite(rate)) return ["rate_invalid"];
  if (rate < 0 || rate > GROUP_LOAN_LIMITS.maxAnnualRatePct) return ["rate_invalid"];
  const scale = 10 ** GROUP_LOAN_LIMITS.ratePrecisionDecimals;
  if (Math.abs(rate * scale - Math.round(rate * scale)) > 1e-6) return ["rate_invalid"];
  return [];
}

export function validateTenure(months: unknown): GroupLoanIssue[] {
  return typeof months === "number" && Number.isInteger(months) && months >= 1 && months <= GROUP_LOAN_LIMITS.maxTenureMonths
    ? []
    : ["tenure_invalid"];
}

export function validateParticipantCount(count: unknown): GroupLoanIssue[] {
  return typeof count === "number" && Number.isInteger(count) && count >= 1 && count <= GROUP_LOAN_LIMITS.maxParticipants
    ? []
    : ["participants_invalid"];
}

function validateMonth(period: unknown): GroupLoanIssue[] {
  return typeof period === "string" && isValidMonthKey(period) ? [] : ["period_invalid"];
}

/** Non-empty, unique, safe member ids within the participant limit. */
export function validateMemberIds(memberIds: unknown): GroupLoanIssue[] {
  if (!Array.isArray(memberIds) || memberIds.length === 0) return ["members_required"];
  if (memberIds.length > GROUP_LOAN_LIMITS.maxParticipants) return ["too_many_members"];
  if (!memberIds.every((id) => isSafeKey(id))) return ["member_invalid"];
  if (new Set(memberIds).size !== memberIds.length) return ["member_duplicate"];
  return [];
}

// ---------------------------------------------------------------------------
// A. Principal
// ---------------------------------------------------------------------------

export type GroupLoanPrincipalInput = Pick<
  GroupLoanTermsInput,
  "mode" | "principalPerMember" | "groupPrincipal" | "participantCount"
>;

/**
 * The group's sanctioned principal (what the bank approved).
 *   per_member: principalPerMember × participantCount (exact, in paise)
 *   total:      groupPrincipal
 */
export function groupLoanPrincipal(input: GroupLoanPrincipalInput): Result<{ sanctionedPrincipal: number }> {
  if (!isGroupLoanMode(input.mode)) return { ok: false, issues: ["mode_invalid"] };
  const issues = validateParticipantCount(input.participantCount);
  if (input.mode === "per_member") {
    issues.push(...amountIssues(input.principalPerMember, "principal"));
    if (issues.length > 0) return { ok: false, issues };
    const principal = fromPaise(toPaise(input.principalPerMember!) * input.participantCount);
    if (principal > GROUP_LOAN_LIMITS.maxAmount) return { ok: false, issues: ["principal_too_large"] };
    return { ok: true, sanctionedPrincipal: principal };
  }
  issues.push(...amountIssues(input.groupPrincipal, "principal"));
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, sanctionedPrincipal: roundMoney(input.groupPrincipal!) };
}

/**
 * Phase 2.2: the explicitly chosen interest-bearing principal is a valid
 * positive amount and no more than the sanctioned principal.
 */
export function validateInterestBearingPrincipal(value: unknown, sanctionedPrincipal: number): GroupLoanIssue[] {
  if (validatePositiveAmount(value).length > 0) return ["interest_bearing_invalid"];
  if (toPaise(value as number) > toPaise(sanctionedPrincipal)) return ["interest_bearing_exceeds_sanctioned"];
  return [];
}

// ---------------------------------------------------------------------------
// B. Reducing-balance projection
// ---------------------------------------------------------------------------

export type GroupLoanScheduleInput = {
  principal: number;
  annualRatePct: number;
  tenureMonths: number;
  /** YYYY-MM of the first installment. */
  firstPeriod: string;
};

export type GroupLoanProjection = {
  calcVersion: number;
  principal: number;
  monthlyRate: number;
  /** The regular installment (rows other than the last). */
  installment: number;
  rows: GroupLoanScheduleRow[];
  totalInterest: number;
  totalPayment: number;
};

export function validateScheduleInput(input: GroupLoanScheduleInput): GroupLoanIssue[] {
  const issues = [
    ...amountIssues(input.principal, "principal"),
    ...validateAnnualRate(input.annualRatePct),
    ...validateTenure(input.tenureMonths),
    ...validateMonth(input.firstPeriod),
  ];
  if (issues.length === 0 && input.principal < input.tenureMonths) issues.push("principal_too_small");
  return issues;
}

/**
 * The projected schedule, calcVersion 1:
 *   r   = annualRatePct / 12 / 100
 *   EMI = P·r·(1+r)^n / ((1+r)^n − 1), or P / n when r = 0; rounded to the paisa
 *   each row: interest = round(opening × r); principal = EMI − interest
 *             (never more than the opening balance, never below 0)
 *   last row: principal = the whole remaining balance, so closing = 0 and the
 *             principal column adds up to P exactly; its payment absorbs every
 *             rounding difference.
 * Row i is due in firstPeriod + i months. A projection is never evidence that
 * anything was paid.
 */
export function projectGroupLoanSchedule(input: GroupLoanScheduleInput): Result<{ projection: GroupLoanProjection }> {
  const issues = validateScheduleInput(input);
  if (issues.length > 0) return { ok: false, issues };

  const n = input.tenureMonths;
  const r = input.annualRatePct / 12 / 100;
  const principalPaise = toPaise(input.principal);
  let emi: number;
  if (r === 0) {
    emi = input.principal / n;
  } else {
    const growth = Math.pow(1 + r, n);
    emi = (input.principal * r * growth) / (growth - 1);
  }
  const installmentPaise = toPaise(emi);

  const rows: GroupLoanScheduleRow[] = [];
  let balance = principalPaise;
  let interestSum = 0;
  let paymentSum = 0;
  for (let i = 0; i < n; i += 1) {
    const opening = balance;
    const interest = toPaise(fromPaise(opening) * r);
    const last = i === n - 1;
    const principal = last ? opening : Math.max(0, Math.min(opening, installmentPaise - interest));
    const payment = interest + principal;
    balance = opening - principal;
    interestSum += interest;
    paymentSum += payment;
    rows.push({
      installment: i + 1,
      period: shiftMonthKey(input.firstPeriod, i),
      opening: fromPaise(opening),
      interest: fromPaise(interest),
      principal: fromPaise(principal),
      payment: fromPaise(payment),
      closing: fromPaise(balance),
    });
  }

  return {
    ok: true,
    projection: {
      calcVersion: GROUP_LOAN_CALC_VERSION,
      principal: fromPaise(principalPaise),
      monthlyRate: r,
      installment: fromPaise(installmentPaise),
      rows,
      totalInterest: fromPaise(interestSum),
      totalPayment: fromPaise(paymentSum),
    },
  };
}

/**
 * The reverse of the usual direction: given a principal, rate and a FIXED
 * monthly installment the group has actually agreed to pay (rather than a
 * chosen tenure), find the smallest whole number of months that pays it off.
 *
 * Simulated in whole paise, month by month — the same reducing-balance
 * mechanics `projectGroupLoanSchedule` itself applies (interest on the
 * opening balance, the rest of the fixed payment reduces principal, the
 * last month pays off exactly whatever remains even if that's less than a
 * full installment) — rather than the closed-form EMI formula solved for
 * `n`, which is numerically sensitive right at a whole-month boundary once
 * the installment itself is already rounded to the paisa (the exact case
 * this function is normally called with: a real EMI, rounded, fed back in).
 *
 * Refuses an installment that doesn't even cover a month's interest (the
 * balance would never shrink) or that would still take longer than
 * `GROUP_LOAN_LIMITS.maxTenureMonths` to clear.
 */
export function solveGroupLoanTenure(input: {
  principal: number;
  annualRatePct: number;
  installment: number;
}): Result<{ tenureMonths: number }> {
  const issues: GroupLoanIssue[] = [
    ...amountIssues(input.principal, "principal"),
    ...validateAnnualRate(input.annualRatePct),
    ...amountIssues(input.installment, "amount"),
  ];
  if (issues.length > 0) return { ok: false, issues: [...new Set(issues)] };

  const r = input.annualRatePct / 12 / 100;
  const installmentPaise = toPaise(input.installment);
  let balance = toPaise(input.principal);
  let months = 0;
  while (balance > 0 && months < GROUP_LOAN_LIMITS.maxTenureMonths) {
    const interest = toPaise(fromPaise(balance) * r);
    if (installmentPaise <= interest) return { ok: false, issues: ["installment_too_small"] };
    balance -= Math.min(balance, installmentPaise - interest);
    months += 1;
  }
  if (balance > 0) return { ok: false, issues: ["installment_too_small"] };
  return { ok: true, tenureMonths: Math.max(1, months) };
}

/**
 * Sanctioned principal + terms + schedule, from what the user entered. The
 * schedule runs on the explicitly chosen `interestBearingPrincipal`
 * (Phase 2.2), never on the sanctioned amount by default.
 */
export function projectGroupLoan(
  input: GroupLoanTermsInput
): Result<{ sanctionedPrincipal: number; interestBearingPrincipal: number; projection: GroupLoanProjection }> {
  const sanctioned = groupLoanPrincipal(input);
  const issues: GroupLoanIssue[] = sanctioned.ok ? [] : [...sanctioned.issues];
  if (sanctioned.ok) issues.push(...validateInterestBearingPrincipal(input.interestBearingPrincipal, sanctioned.sanctionedPrincipal));
  issues.push(...validateAnnualRate(input.annualRatePct), ...validateTenure(input.tenureMonths), ...validateMonth(input.firstPeriod));
  if (!sanctioned.ok || issues.length > 0) return { ok: false, issues: [...new Set(issues)] };
  const interestBearingPrincipal = roundMoney(input.interestBearingPrincipal);
  const projected = projectGroupLoanSchedule({
    principal: interestBearingPrincipal,
    annualRatePct: input.annualRatePct,
    tenureMonths: input.tenureMonths,
    firstPeriod: input.firstPeriod,
  });
  if (!projected.ok) return projected;
  return { ok: true, sanctionedPrincipal: sanctioned.sanctionedPrincipal, interestBearingPrincipal, projection: projected.projection };
}

export function scheduleRowFor(
  loan: Pick<GroupLoan, "schedule">,
  period: string
): GroupLoanScheduleRow | null {
  return loan.schedule.find((row) => row.period === period) ?? null;
}

// ---------------------------------------------------------------------------
// C. Equal allocation
// ---------------------------------------------------------------------------

/**
 * Splits `total` equally across `memberIds`, exact to the paisa. Each member
 * gets floor(total / n) paise; the leftover paise go one each to the first
 * members in sorted id order, so every device produces the same split and the
 * dues add up to `total` exactly.
 */
export function allocateEqually(total: number, memberIds: readonly string[]): Result<{ dues: Record<string, number> }> {
  const issues = [...amountIssues(total, "amount"), ...validateMemberIds(memberIds)];
  if (issues.length > 0) return { ok: false, issues };
  const totalPaise = toPaise(total);
  const sorted = [...memberIds].sort();
  const base = Math.floor(totalPaise / sorted.length);
  const remainder = totalPaise - base * sorted.length;
  const dues: Record<string, number> = {};
  sorted.forEach((id, index) => {
    dues[id] = fromPaise(base + (index < remainder ? 1 : 0));
  });
  return { ok: true, dues };
}

// ---------------------------------------------------------------------------
// D. Effective-dated allocation
// ---------------------------------------------------------------------------

export function validateGroupLoanAllocation(allocation: GroupLoanAllocation): GroupLoanIssue[] {
  const issues = [...validateMonth(allocation.effectivePeriod), ...validateMemberIds(allocation.memberIds)];
  if (allocation.savingsPerMember !== undefined && validatePositiveAmount(allocation.savingsPerMember).length > 0) {
    issues.push("savings_invalid");
  }
  if (
    typeof allocation.approvedAtMs !== "number" ||
    !Number.isFinite(allocation.approvedAtMs) ||
    allocation.approvedAtMs <= 0 ||
    typeof allocation.approvedBy !== "string" ||
    allocation.approvedBy.trim() === ""
  ) {
    issues.push("approval_required");
  }
  if ((allocation.note ?? "").length > GROUP_LOAN_LIMITS.allocationNoteMax) issues.push("note_too_long");
  return issues;
}

/**
 * The allocation in force for `period`: the one with the latest
 * `effectivePeriod` on or before it (on a tie, the later entry). Null before
 * the first allocation. Earlier months keep resolving to their own allocation,
 * so a later change never rewrites them.
 */
export function allocationFor(
  loan: Pick<GroupLoan, "allocations">,
  period: string
): GroupLoanAllocation | null {
  let found: GroupLoanAllocation | null = null;
  for (const allocation of loan.allocations) {
    if (allocation.effectivePeriod > period) continue;
    if (!found || allocation.effectivePeriod >= found.effectivePeriod) found = allocation;
  }
  return found;
}

export type GroupLoanMemberDues = {
  period: string;
  row: GroupLoanScheduleRow;
  allocation: GroupLoanAllocation;
  /** Each member's share of the projected installment for `period`. */
  dues: Record<string, number>;
  /** Separate thrift / savings per member, when set. Not part of `dues`. */
  savingsPerMember: number | null;
};

/**
 * What each member owes toward the loan for `period`: the frozen schedule
 * row's payment split equally across the allocation in force that month.
 * Null when the month has no installment or no allocation.
 */
export function memberDuesFor(
  loan: Pick<GroupLoan, "schedule" | "allocations">,
  period: string
): GroupLoanMemberDues | null {
  const row = scheduleRowFor(loan, period);
  const allocation = allocationFor(loan, period);
  if (!row || !allocation) return null;
  const split = allocateEqually(row.payment, allocation.memberIds);
  if (!split.ok) return null;
  return { period, row, allocation, dues: split.dues, savingsPerMember: allocation.savingsPerMember ?? null };
}

export type GroupLoanMemberDueRow = {
  memberId: string;
  /** This member's share of the installment in force for `period` (`memberDuesFor`). 0 when not allocated. */
  expected: number;
  /** Received toward the loan's repayment purpose this period, net of reversals (`memberMonthStatus`). */
  received: number;
  pending: number;
  state: MemberMonthState;
};

export type GroupLoanMonthDues = {
  period: string;
  /** Null before the first installment or allocation (nothing is owed yet). */
  dues: GroupLoanMemberDues | null;
  rows: GroupLoanMemberDueRow[];
  expectedTotal: number;
  collected: number;
  pending: number;
};

/**
 * Group Loan Phase 4F: member-wise dues toward the loan's own repayment
 * purpose for `period` — **member contributions into the fund**, never the
 * loan's actual bank repayments or its stored `totals`. Composes two
 * existing, already-tested pure functions rather than re-implementing
 * either:
 *   - `memberDuesFor` for what's owed (the frozen schedule's row split
 *     across whichever allocation is effective for `period` — effective-
 *     dated, so an earlier month never moves when a later allocation is
 *     added);
 *   - `memberMonthStatus` for what's actually been received (contribution
 *     and reversal events on the loan's own purpose for that member and
 *     month) — already handles several partial contributions in one month.
 * Scoped to `loan.purposeId` only; `fund.purposes`'s own `expectedPerMember`
 * (what ordinary purposes use) is never read here, since a loan purpose
 * never has one set — its "expected" always comes from the loan itself.
 */
export function groupLoanMemberDues(
  loan: Pick<GroupLoan, "schedule" | "allocations" | "purposeId">,
  fund: Pick<GroupFund, "purposes">,
  monthEvents: readonly GroupFundEvent[],
  period: string
): GroupLoanMonthDues {
  const dues = memberDuesFor(loan, period);
  const memberIds = dues?.allocation.memberIds ?? [];
  const rows: GroupLoanMemberDueRow[] = memberIds.map((memberId) => {
    const expected = roundMoney(dues?.dues[memberId] ?? 0);
    const { received } = memberMonthStatus(fund, monthEvents, memberId, loan.purposeId, period);
    const pending = roundMoney(Math.max(0, expected - received));
    const state: MemberMonthState = pending <= 0.005 ? "paid" : received > 0.005 ? "partial" : "unpaid";
    return { memberId, expected, received, pending, state };
  });
  const expectedTotal = roundMoney(rows.reduce((sum, r) => sum + r.expected, 0));
  const collected = roundMoney(rows.reduce((sum, r) => sum + r.received, 0));
  const pending = roundMoney(Math.max(0, expectedTotal - collected));
  return { period, dues, rows, expectedTotal, collected, pending };
}

function cleanAllocation(allocation: GroupLoanAllocation): GroupLoanAllocation {
  const out: GroupLoanAllocation = {
    effectivePeriod: allocation.effectivePeriod,
    memberIds: [...allocation.memberIds].sort(),
    approvedAtMs: allocation.approvedAtMs,
    approvedBy: allocation.approvedBy.trim(),
  };
  if (allocation.savingsPerMember !== undefined) out.savingsPerMember = roundMoney(allocation.savingsPerMember);
  const note = (allocation.note ?? "").trim();
  if (note) out.note = note;
  return out;
}

/** The first allocation, created with the loan: every participant, from the first installment. */
export function initialGroupLoanAllocation(
  terms: Pick<GroupLoanTermsInput, "participantCount" | "firstPeriod">,
  allocation: GroupLoanAllocation
): Result<{ allocation: GroupLoanAllocation }> {
  const issues = validateGroupLoanAllocation(allocation);
  if (allocation.effectivePeriod !== terms.firstPeriod) issues.push("allocation_must_start_loan");
  if (Array.isArray(allocation.memberIds) && allocation.memberIds.length !== terms.participantCount) {
    issues.push("participants_mismatch");
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, allocation: cleanAllocation(allocation) };
}

/**
 * Appends an approved membership change. The list is append-only:
 *   - it starts after the latest existing allocation and no earlier than
 *     `currentPeriod`, so no past month's dues change;
 *   - it starts within the schedule;
 *   - it must actually change who shares the loan or the savings amount.
 * Earlier allocations are returned untouched.
 */
export function appendGroupLoanAllocation(
  loan: Pick<GroupLoan, "status" | "firstPeriod" | "schedule" | "allocations">,
  change: GroupLoanAllocation,
  currentPeriod: string
): Result<{ allocations: GroupLoanAllocation[] }> {
  if (loan.status === "closed") return { ok: false, issues: ["loan_closed"] };
  const issues = [...validateGroupLoanAllocation(change), ...validateMonth(currentPeriod)];
  if (issues.length > 0) return { ok: false, issues };
  if (loan.allocations.length >= GROUP_LOAN_LIMITS.maxAllocations) return { ok: false, issues: ["too_many_allocations"] };

  const lastPeriod = loan.schedule[loan.schedule.length - 1]?.period;
  if (loan.allocations.length === 0) {
    if (change.effectivePeriod !== loan.firstPeriod) issues.push("allocation_must_start_loan");
  } else {
    const latest = loan.allocations.reduce((max, a) => (a.effectivePeriod > max ? a.effectivePeriod : max), "");
    if (change.effectivePeriod <= latest) issues.push("allocation_not_after_previous");
    if (change.effectivePeriod < currentPeriod) issues.push("allocation_retroactive");
    const inForce = allocationFor(loan, change.effectivePeriod);
    const clean = cleanAllocation(change);
    if (
      inForce &&
      inForce.memberIds.length === clean.memberIds.length &&
      [...inForce.memberIds].sort().every((id, i) => id === clean.memberIds[i]) &&
      (inForce.savingsPerMember ?? null) === (clean.savingsPerMember ?? null)
    ) {
      issues.push("allocation_unchanged");
    }
  }
  if (!lastPeriod || change.effectivePeriod > lastPeriod) issues.push("allocation_after_loan");
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, allocations: [...loan.allocations, cleanAllocation(change)] };
}

// ---------------------------------------------------------------------------
// E. Actual repayments
// ---------------------------------------------------------------------------

/** Totals of a new loan: nothing repaid, the whole interest-bearing principal outstanding. */
export function emptyGroupLoanTotals(interestBearingPrincipal: number): GroupLoanTotals {
  return { principalRepaid: 0, interestPaid: 0, outstanding: roundMoney(interestBearingPrincipal) };
}

/**
 * An actual repayment's split, as entered by the user (the bank's figures).
 * The split policy itself is not decided here: any principal / interest pair
 * that adds up to the amount is accepted, as long as principal does not
 * exceed what is outstanding. Interest-only payments are allowed.
 */
export function validateGroupLoanRepayment(split: GroupLoanRepaymentSplit, outstanding: number): GroupLoanIssue[] {
  const issues = amountIssues(split.amount, "amount");
  if (!isNonNegativeMoney(split.principalPart) || !isNonNegativeMoney(split.interestPart)) issues.push("split_invalid");
  if (issues.length > 0) return issues;
  if (toPaise(split.principalPart) + toPaise(split.interestPart) !== toPaise(split.amount)) return ["split_mismatch"];
  if (toPaise(split.principalPart) > toPaise(outstanding)) return ["exceeds_outstanding"];
  return [];
}

/** A split from the amount paid and the interest the bank charged; the rest is principal. */
export function splitFromInterest(
  amount: number,
  interestPart: number,
  outstanding: number
): Result<{ split: GroupLoanRepaymentSplit }> {
  const amountIssue = amountIssues(amount, "amount");
  if (amountIssue.length > 0) return { ok: false, issues: amountIssue };
  if (!isNonNegativeMoney(interestPart) || toPaise(interestPart) > toPaise(amount)) {
    return { ok: false, issues: ["split_invalid"] };
  }
  const split = {
    amount: roundMoney(amount),
    interestPart: roundMoney(interestPart),
    principalPart: fromPaise(toPaise(amount) - toPaise(interestPart)),
  };
  const issues = validateGroupLoanRepayment(split, outstanding);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, split };
}

/** Totals after one repayment (`sign` −1 undoes it). Pure; stored figures in, stored figures out. */
export function applyGroupLoanRepayment(
  totals: GroupLoanTotals,
  split: Pick<GroupLoanRepaymentSplit, "principalPart" | "interestPart">,
  sign: 1 | -1 = 1
): GroupLoanTotals {
  return {
    principalRepaid: fromPaise(toPaise(totals.principalRepaid) + sign * toPaise(split.principalPart)),
    interestPaid: fromPaise(toPaise(totals.interestPaid) + sign * toPaise(split.interestPart)),
    outstanding: fromPaise(toPaise(totals.outstanding) - sign * toPaise(split.principalPart)),
  };
}

/** One signed repayment movement, in paise. */
type Movement = { eventId: string; period: string; sign: 1 | -1; principal: number; interest: number; advance: number };

function periodOf(event: Pick<GroupLoanEventLike, "period" | "date">): string {
  return event.period ?? event.date.slice(0, 7);
}

/**
 * Phase 3A.3: `advanceAmount` (missing/0 = no organiser advance on this
 * repayment) is folded into the same payout event, so it is validated and
 * carried alongside the principal/interest split rather than as a separate
 * event's own row.
 */
function validParts(event: GroupLoanEventLike): { principal: number; interest: number; advance: number } | null {
  if (!isNonNegativeMoney(event.principalPart) || !isNonNegativeMoney(event.interestPart)) return null;
  const principal = toPaise(event.principalPart);
  const interest = toPaise(event.interestPart);
  if (principal + interest !== toPaise(event.amount)) return null;
  const advanceRaw = event.advanceAmount;
  if (advanceRaw !== undefined && (!isNonNegativeMoney(advanceRaw) || toPaise(advanceRaw) > toPaise(event.amount))) return null;
  return { principal, interest, advance: advanceRaw !== undefined ? toPaise(advanceRaw) : 0 };
}

/**
 * The loan's repayments and their reversals, in history order. A repayment is
 * a `payout` with this `loanId` and a valid split. A reversal of one negates
 * exactly what the original did (its own copied split if valid, else the
 * original's) and counts in the original's month. Malformed rows are listed in
 * `invalidEventIds`, never guessed.
 */
function loanMovements(events: readonly GroupLoanEventLike[], loanId: string) {
  const repayments = new Map<string, Movement>();
  const reversed = new Set<string>();
  const movements: Movement[] = [];
  const invalidEventIds: string[] = [];
  for (const event of events) {
    if (event.kind === "payout" && event.loanId === loanId) {
      const parts = validParts(event);
      if (!parts) {
        invalidEventIds.push(event.id);
        continue;
      }
      const movement: Movement = { eventId: event.id, period: periodOf(event), sign: 1, ...parts };
      repayments.set(event.id, movement);
      movements.push(movement);
    } else if (event.kind === "reversal" && event.reversedKind === "payout") {
      const original = event.reversalOf ? repayments.get(event.reversalOf) : undefined;
      if (!original && event.loanId !== loanId) continue;
      if (!original || reversed.has(original.eventId)) {
        invalidEventIds.push(event.id);
        continue;
      }
      const own = event.loanId === loanId ? validParts(event) : null;
      if (own && (own.principal !== original.principal || own.interest !== original.interest || own.advance !== original.advance)) {
        invalidEventIds.push(event.id);
        continue;
      }
      reversed.add(original.eventId);
      movements.push({ ...original, eventId: event.id, sign: -1 });
    }
  }
  return { movements, invalidEventIds };
}

export type GroupLoanRebuild = {
  totals: GroupLoanTotals;
  /** Repayment / reversal events that could not be counted (bad split, unknown target, double undo). */
  invalidEventIds: string[];
};

/**
 * The totals a loan should store, from the fund's event history in order.
 * Phase 3A.3: `advanced` is rebuilt here too, from repayments' own
 * `advanceAmount` (net of reversals) — no longer from a separate
 * `organiser_advance` event kind (see `rebuildGroupLoanFundingTotals`).
 */
export function rebuildGroupLoanTotals(
  events: readonly GroupLoanEventLike[],
  loan: Pick<GroupLoan, "id" | "interestBearingPrincipal">
): GroupLoanRebuild {
  const { movements, invalidEventIds } = loanMovements(events, loan.id);
  let principal = 0;
  let interest = 0;
  let advanced = 0;
  for (const m of movements) {
    principal += m.sign * m.principal;
    interest += m.sign * m.interest;
    advanced += m.sign * m.advance;
  }
  return {
    totals: {
      principalRepaid: fromPaise(principal),
      interestPaid: fromPaise(interest),
      outstanding: fromPaise(toPaise(loan.interestBearingPrincipal) - principal),
      // Optional, missing (= 0) when nothing in the history ever carried an
      // advance — matches emptyGroupLoanTotals() and every other optional
      // bucket in this codebase (loanDisbursed, advances, ...).
      ...(advanced !== 0 ? { advanced: fromPaise(advanced) } : {}),
    },
    invalidEventIds,
  };
}

export type GroupLoanFundingTotals = {
  /** The bank's actual disbursement, net of reversals. */
  disbursedPrincipal: number;
  /** Advances paid back to the organiser, net of reversals. */
  advanceRepaid: number;
};

const FUNDING_KEYS = {
  loan_disbursement: "disbursedPrincipal",
  advance_repayment: "advanceRepaid",
} as const;
type FundingKind = keyof typeof FUNDING_KEYS;
const isFundingKind = (kind: unknown): kind is FundingKind => typeof kind === "string" && kind in FUNDING_KEYS;

/**
 * Phase 2.1: the loan's disbursement and advance-repaid totals from the
 * history. Each event of these kinds with this `loanId` counts once; a
 * reversal takes back exactly its original's amount. Malformed rows (a
 * reversal of an unknown event, a second undo, an amount that differs from
 * the original) are listed, never guessed.
 *
 * Phase 3A.3: `advanced` moved to `rebuildGroupLoanTotals` — it is now a
 * field on the repayment `payout` event itself, not a separate event kind.
 */
export function rebuildGroupLoanFundingTotals(
  events: readonly GroupLoanEventLike[],
  loan: Pick<GroupLoan, "id">
): { totals: GroupLoanFundingTotals; invalidEventIds: string[] } {
  const sums: Record<keyof GroupLoanFundingTotals, number> = { disbursedPrincipal: 0, advanceRepaid: 0 };
  const originals = new Map<string, { key: keyof GroupLoanFundingTotals; paise: number }>();
  const reversed = new Set<string>();
  const invalidEventIds: string[] = [];
  for (const event of events) {
    if (isFundingKind(event.kind) && event.loanId === loan.id) {
      if (!isNonNegativeMoney(event.amount) || event.amount <= 0) {
        invalidEventIds.push(event.id);
        continue;
      }
      const key = FUNDING_KEYS[event.kind];
      const paise = toPaise(event.amount);
      originals.set(event.id, { key, paise });
      sums[key] += paise;
    } else if (event.kind === "reversal" && isFundingKind(event.reversedKind)) {
      const original = event.reversalOf ? originals.get(event.reversalOf) : undefined;
      if (!original && event.loanId !== loan.id) continue;
      if (!original || reversed.has(event.reversalOf!) || toPaise(event.amount) !== original.paise) {
        invalidEventIds.push(event.id);
        continue;
      }
      reversed.add(event.reversalOf!);
      sums[original.key] -= original.paise;
    }
  }
  return {
    totals: {
      disbursedPrincipal: fromPaise(sums.disbursedPrincipal),
      advanceRepaid: fromPaise(sums.advanceRepaid),
    },
    invalidEventIds,
  };
}

/**
 * Compares a loan's stored totals with its history. Empty = the stored
 * numbers are exactly what the repayments add up to. Also reports a history
 * that repays more principal than was borrowed, and every event that could
 * not be counted (`events.<id>`). Phase 2.1: also the disbursement and
 * advance totals (missing = 0), and advances paid back beyond what was
 * advanced.
 */
export function reconcileGroupLoan(
  loan: Pick<GroupLoan, "id" | "interestBearingPrincipal" | "totals">,
  events: readonly GroupLoanEventLike[]
): GroupFundDifference[] {
  const { totals, invalidEventIds } = rebuildGroupLoanTotals(events, loan);
  const diffs: GroupFundDifference[] = [];
  for (const key of ["principalRepaid", "interestPaid", "outstanding", "advanced"] as const) {
    const stored = roundMoney(loan.totals?.[key] ?? 0);
    const expected = roundMoney(totals[key] ?? 0);
    if (Math.abs(stored - expected) > 0.005) diffs.push({ field: `totals.${key}`, stored, expected });
  }
  if (totals.outstanding < -0.005) {
    diffs.push({ field: "totals.outstanding.belowZero", stored: roundMoney(loan.totals?.outstanding ?? 0), expected: 0 });
  }
  const funding = rebuildGroupLoanFundingTotals(events, loan);
  for (const key of ["disbursedPrincipal", "advanceRepaid"] as const) {
    const stored = roundMoney(loan.totals?.[key] ?? 0);
    if (Math.abs(stored - funding.totals[key]) > 0.005) diffs.push({ field: `totals.${key}`, stored, expected: funding.totals[key] });
  }
  const advanced = roundMoney(totals.advanced ?? 0);
  if (funding.totals.advanceRepaid - advanced > 0.005) {
    diffs.push({ field: "totals.advanceRepaid.exceedsAdvanced", stored: funding.totals.advanceRepaid, expected: advanced });
  }
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const id of [...invalidEventIds, ...funding.invalidEventIds]) {
    const e = byId.get(id)!;
    diffs.push({
      field: `events.${id}`,
      stored: roundMoney(e.amount),
      expected: roundMoney((e.principalPart ?? 0) + (e.interestPart ?? 0)),
    });
  }
  return diffs;
}

// ---------------------------------------------------------------------------
// Phase 2.2: the organiser's personal net worth
// ---------------------------------------------------------------------------

/**
 * What the group still owes the organiser for one loan's advances:
 * advanced − advanceRepaid, from the loan's stored totals (never re-added
 * from events). Never below zero.
 */
export function groupLoanAdvanceOwed(loan: Pick<GroupLoan, "totals">): number {
  return fromPaise(Math.max(0, toPaise(loan.totals?.advanced ?? 0) - toPaise(loan.totals?.advanceRepaid ?? 0)));
}

/**
 * The net-worth input "Owed to you by group funds": outstanding organiser
 * advances across every loan, open or closed. Deliberately reads only the
 * advance totals — a group loan's outstanding principal is the group's debt,
 * never the organiser's personal liability, and is not part of this or any
 * net-worth figure.
 */
export function totalGroupLoanAdvancesOwed(loans: readonly Pick<GroupLoan, "totals">[]): number {
  return fromPaise(loans.reduce((sum, loan) => sum + toPaise(groupLoanAdvanceOwed(loan)), 0));
}

export type GroupLoanPeriodComparison = {
  period: string;
  installment: number;
  projectedPayment: number;
  projectedPrincipal: number;
  projectedInterest: number;
  /** Net of reversals; 0 when nothing was recorded. Never inferred from the schedule. */
  actualPaid: number;
  actualPrincipal: number;
  actualInterest: number;
  /** actualPaid − projectedPayment (negative = less than projected). */
  variance: number;
};

export type GroupLoanActualOutsideSchedule = {
  period: string;
  actualPaid: number;
  actualPrincipal: number;
  actualInterest: number;
};

/**
 * The frozen projection beside what was actually repaid, month by month.
 * Partial and multiple repayments in a month are summed. Repayments in a
 * month with no projected installment are listed separately.
 */
export function compareScheduleToActual(
  loan: Pick<GroupLoan, "id" | "schedule">,
  events: readonly GroupLoanEventLike[]
): { rows: GroupLoanPeriodComparison[]; outsideSchedule: GroupLoanActualOutsideSchedule[] } {
  const { movements } = loanMovements(events, loan.id);
  const actual = new Map<string, { principal: number; interest: number }>();
  for (const m of movements) {
    const cur = actual.get(m.period) ?? { principal: 0, interest: 0 };
    actual.set(m.period, { principal: cur.principal + m.sign * m.principal, interest: cur.interest + m.sign * m.interest });
  }
  const rows = loan.schedule.map((row) => {
    const a = actual.get(row.period) ?? { principal: 0, interest: 0 };
    actual.delete(row.period);
    const paid = a.principal + a.interest;
    return {
      period: row.period,
      installment: row.installment,
      projectedPayment: row.payment,
      projectedPrincipal: row.principal,
      projectedInterest: row.interest,
      actualPaid: fromPaise(paid),
      actualPrincipal: fromPaise(a.principal),
      actualInterest: fromPaise(a.interest),
      variance: fromPaise(paid - toPaise(row.payment)),
    };
  });
  const outsideSchedule = [...actual.entries()]
    .filter(([, a]) => a.principal !== 0 || a.interest !== 0)
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([period, a]) => ({
      period,
      actualPaid: fromPaise(a.principal + a.interest),
      actualPrincipal: fromPaise(a.principal),
      actualInterest: fromPaise(a.interest),
    }));
  return { rows, outsideSchedule };
}
