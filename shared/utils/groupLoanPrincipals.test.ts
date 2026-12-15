import { describe, expect, it } from "vitest";

import type { GroupFund, GroupFundEvent } from "../types/groupFund";
import type { GroupLoan } from "../types/groupFundLoan";
import { reconcileGroupFund } from "./groupFundMath";
import { emptyGroupFundTotals } from "./groupFundModel";
import {
  buildCloseGroupLoan,
  buildCreateGroupLoan,
  buildEditGroupFund,
  buildLoanAllocationChange,
  buildLoanDisbursement,
  buildLoanRepayment,
  buildOpening,
  buildReopenGroupLoan,
  type CreateGroupLoanInput,
  type GroupFundWritePlan,
  type GroupFundWriteResult,
} from "./groupFundWrites";
import { projectGroupLoanSchedule, reconcileGroupLoan } from "./groupLoanMath";

/**
 * Group Loan Phase 2.2 — docs/GROUP_LOAN_PHASE_2_2.md:
 *   §1 sanctioned vs disbursed vs interest-bearing principal
 *   §4 reopen reason
 */

const UID = "u1";
const NOW = new Date(2026, 3, 15, 12).getTime();
const ctx = (eventId = "ev1", nowMs = NOW) => ({ uid: UID, nowMs, eventId });

function plan(result: GroupFundWriteResult): GroupFundWritePlan {
  if (!result.ok) throw new Error(`expected ok, got ${result.issues.join(",")}`);
  return result.plan;
}
const issuesOf = (result: GroupFundWriteResult) => (result.ok ? [] : result.issues);

const baseFund = (): GroupFund => ({
  id: "f1",
  name: "Dokra",
  status: "active",
  purposes: [{ id: "podupu", name: "Podupu", cadence: "monthly" }],
  members: [
    { id: "m1", name: "Ravi" },
    { id: "m2", name: "Sita" },
    { id: "m3", name: "Anu" },
    { id: "m4", name: "Lakshmi" },
  ],
  totals: emptyGroupFundTotals(),
  byPurpose: {},
  heldByAccount: {},
  version: 1,
});

/** The approved example: ₹1,20,000 sanctioned, ₹1,00,000 interest-bearing. */
const loanInput = (over: Partial<CreateGroupLoanInput> = {}): CreateGroupLoanInput => ({
  loanId: "L1",
  name: "SBI loan",
  mode: "total",
  groupPrincipal: 120_000,
  interestBearingPrincipal: 100_000,
  annualRatePct: 12,
  tenureMonths: 12,
  firstPeriod: "2026-01",
  memberIds: ["m1", "m2", "m3", "m4"],
  ...over,
});

type S = { fund: GroupFund; loans: Record<string, GroupLoan>; events: GroupFundEvent[] };

function setPath(target: Record<string, unknown>, path: string, delta: number) {
  const parts = path.split(".");
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    cursor[part] = (cursor[part] as Record<string, unknown>) ?? {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1];
  cursor[last] = Math.round((((cursor[last] as number) ?? 0) + delta) * 100) / 100;
}

function apply(state: S, p: GroupFundWritePlan): S {
  const fund = structuredClone(state.fund) as unknown as Record<string, unknown>;
  if (p.mode !== "none") {
    for (const [path, delta] of Object.entries(p.increments)) setPath(fund, path, delta);
    Object.assign(fund, p.fields);
    fund.version = p.version.kind === "increment" ? ((fund.version as number) ?? 0) + 1 : p.version.next;
  }
  const loans = structuredClone(state.loans);
  if (p.loan) {
    if (p.loan.mode === "create") {
      loans[p.loan.loanId] = { ...(p.loan.fields as Omit<GroupLoan, "id">), id: p.loan.loanId };
    } else {
      const loan = loans[p.loan.loanId] as unknown as Record<string, unknown>;
      for (const [path, delta] of Object.entries(p.loan.increments)) setPath(loan, path, delta);
      Object.assign(loan, p.loan.fields);
      loan.version = p.loan.version.kind === "increment" ? ((loan.version as number) ?? 0) + 1 : p.loan.version.next;
    }
  }
  return { fund: fund as unknown as GroupFund, loans, events: [...state.events, ...p.events] };
}
const step = (s: S, r: GroupFundWriteResult) => apply(s, plan(r));

function created(over: Partial<CreateGroupLoanInput> = {}): S {
  const s: S = { fund: baseFund(), loans: {}, events: [] };
  return step(s, buildCreateGroupLoan(ctx("create"), s.fund, loanInput(over)));
}

const repay = (s: S, id: string, amount: number, principalPart: number, interestPart: number) =>
  buildLoanRepayment(ctx(id), s.fund, s.loans.L1, { amount, principalPart, interestPart, date: "2026-01-25", accountId: "hdfc" });

/** Money already held in the repayment purpose, so repayments can be recorded. */
const fundRepayments = (s: S, amount: number) =>
  step(s, buildOpening(ctx("open"), s.fund, { purposeId: "L1-loan", amount, date: "2026-01-01", accountId: "hdfc" }));

describe("three distinct principals", () => {
  it("stores sanctioned and interest-bearing separately; the schedule and outstanding use the interest-bearing one", () => {
    const s = created();
    const loan = s.loans.L1;
    expect(loan.sanctionedPrincipal).toBe(120_000);
    expect(loan.interestBearingPrincipal).toBe(100_000);
    expect(loan.totals).toEqual({ principalRepaid: 0, interestPaid: 0, outstanding: 100_000 });
    // Nothing is recorded as disbursed, and nothing is assumed equal.
    expect(loan.totals.disbursedPrincipal).toBeUndefined();
    const expected = projectGroupLoanSchedule({ principal: 100_000, annualRatePct: 12, tenureMonths: 12, firstPeriod: "2026-01" });
    if (!expected.ok) throw new Error("projection");
    expect(loan.schedule).toEqual(expected.projection.rows);
    expect(loan.installment).toBe(8884.88);
    expect(loan.schedule[0].opening).toBe(100_000);
  });

  it("per member: sanctioned = per member × participants; interest-bearing is still chosen separately", () => {
    const s = created({ mode: "per_member", groupPrincipal: undefined, principalPerMember: 30_000 });
    expect(s.loans.L1).toMatchObject({ principalPerMember: 30_000, sanctionedPrincipal: 120_000, interestBearingPrincipal: 100_000 });
  });

  it("the interest-bearing principal is required, positive and no more than the sanctioned amount", () => {
    const issues = (over: Partial<CreateGroupLoanInput>) => issuesOf(buildCreateGroupLoan(ctx(), baseFund(), loanInput(over)));
    expect(issues({ interestBearingPrincipal: 120_000 })).toEqual([]);
    expect(issues({ interestBearingPrincipal: 120_000.01 })).toEqual(["interest_bearing_exceeds_sanctioned"]);
    expect(issues({ interestBearingPrincipal: 0 })).toEqual(["interest_bearing_invalid"]);
    expect(issues({ interestBearingPrincipal: -100 })).toEqual(["interest_bearing_invalid"]);
    expect(issues({ interestBearingPrincipal: undefined as unknown as number })).toEqual(["interest_bearing_invalid"]);
  });

  it("recording the disbursement is a separate event and never changes the interest-bearing principal", () => {
    let s = created();
    const p = plan(buildLoanDisbursement(ctx("d1"), s.fund, s.loans.L1, { amount: 100_000, date: "2026-01-02", accountId: "hdfc" }));
    expect(p.events[0]).toMatchObject({ kind: "loan_disbursement", amount: 100_000 });
    expect(p.loan!.fields).toEqual({ lastEventId: "d1" });
    expect(p.loan!.increments).toEqual({ "totals.disbursedPrincipal": 100_000 });
    s = apply(s, p);
    expect(s.loans.L1).toMatchObject({
      sanctionedPrincipal: 120_000,
      interestBearingPrincipal: 100_000,
      totals: { disbursedPrincipal: 100_000, outstanding: 100_000 },
    });
    expect(s.loans.L1.schedule).toEqual(created().loans.L1.schedule);
  });

  it("a disbursement is bounded by the sanctioned principal, not the interest-bearing one", () => {
    const s = created();
    const disburse = (amount: number) =>
      buildLoanDisbursement(ctx("d"), s.fund, s.loans.L1, { amount, date: "2026-01-02", accountId: "hdfc" });
    expect(issuesOf(disburse(120_000))).toEqual([]);
    expect(issuesOf(disburse(120_000.01))).toEqual(["exceeds_principal"]);
    // Any amount up to the sanctioned principal is accepted; the interest-bearing principal stays as chosen.
    expect(plan(disburse(110_000)).loan!.increments).toEqual({ "totals.disbursedPrincipal": 110_000 });
  });

  it("repayment validation and closure use the interest-bearing principal", () => {
    let s = fundRepayments(created(), 130_000);
    // More principal than the interest-bearing ₹1,00,000 is refused, even though ₹1,20,000 was sanctioned.
    expect(issuesOf(repay(s, "x", 100_000.01, 100_000.01, 0))).toEqual(["exceeds_outstanding"]);
    s = step(s, repay(s, "r1", 60_000, 55_000, 5000));
    expect(issuesOf(buildCloseGroupLoan(ctx(), s.fund, s.loans.L1))).toEqual(["loan_outstanding"]);
    s = step(s, repay(s, "r2", 46_000, 45_000, 1000));
    expect(s.loans.L1.totals).toMatchObject({ principalRepaid: 100_000, outstanding: 0 });
    // Fully repaid on the interest-bearing principal: it closes (₹20,000 of the sanctioned amount was never borrowed).
    const closing = plan(buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
    expect(closing.loan!.fields).toMatchObject({ status: "closed" });
    expect(reconcileGroupLoan(s.loans.L1, s.events)).toEqual([]);
    expect(reconcileGroupFund(s.fund, s.events)).toEqual([]);
  });

  it("no ordinary edit can change any principal or the frozen schedule", () => {
    const s = created();
    // A fund edit never writes the loan document.
    const edit = plan(buildEditGroupFund(ctx(), s.fund, { name: "Dokra 2026" }));
    expect(edit.loan).toBeUndefined();
    // An allocation change writes only the appended allocations.
    const change = plan(
      buildLoanAllocationChange(ctx("alloc"), s.fund, s.loans.L1, { effectivePeriod: "2026-05", memberIds: ["m1", "m2", "m3"], approved: true })
    );
    expect(Object.keys(change.loan!.fields)).toEqual(["allocations"]);
    expect(change.loan!.increments).toEqual({});
  });
});

describe("reopen reason", () => {
  /** L1 repaid on its interest-bearing principal and closed. */
  function closed(): S {
    let s = fundRepayments(created(), 110_000);
    s = step(s, repay(s, "rAll", 106_000, 100_000, 6000));
    return step(s, buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
  }
  const reopen = (s: S, reason: unknown, eventId = "reopen", nowMs = NOW) =>
    buildReopenGroupLoan(ctx(eventId, nowMs), s.fund, s.loans.L1, { approved: true, reason: reason as string });

  it("rejects missing, empty, whitespace-only and over-long reasons", () => {
    const s = closed();
    expect(issuesOf(reopen(s, ""))).toEqual(["reason_required"]);
    expect(issuesOf(reopen(s, "   \n\t "))).toEqual(["reason_required"]);
    expect(issuesOf(reopen(s, undefined))).toEqual(["reason_required"]);
    expect(issuesOf(reopen(s, 42))).toEqual(["reason_required"]);
    expect(issuesOf(reopen(s, "x".repeat(501)))).toEqual(["note_too_long"]);
    expect(issuesOf(reopen(s, "x".repeat(500)))).toEqual([]);
  });

  it("trims the reason and records it with who approved it and when", () => {
    const p = plan(reopen(closed(), "  Bank   reversed the March EMI  "));
    expect(p.loan!.fields).toEqual({
      status: "active",
      reopenedAtMs: NOW,
      reopenHistory: [{ atMs: NOW, by: UID, reason: "Bank reversed the March EMI" }],
    });
  });

  it("keeps every earlier reopen (append-only)", () => {
    let s = closed();
    s = step(s, reopen(s, "First correction"));
    s = step(s, buildCloseGroupLoan(ctx("close2"), s.fund, s.loans.L1));
    const later = NOW + 86_400_000;
    const p = plan(reopen(s, "Second correction", "reopen2", later));
    expect(p.loan!.fields.reopenHistory).toEqual([
      { atMs: NOW, by: UID, reason: "First correction" },
      { atMs: later, by: UID, reason: "Second correction" },
    ]);
  });

  it("still needs approval and still refuses while another loan is active", () => {
    const s = closed();
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: false, reason: "Fix" }))).toEqual(["approval_required"]);
    const withL2 = step(s, buildCreateGroupLoan(ctx("c2"), s.fund, loanInput({ loanId: "L2", name: "Canara loan", firstPeriod: "2026-06" })));
    expect(issuesOf(buildReopenGroupLoan(ctx(), withL2.fund, withL2.loans.L1, { approved: true, reason: "Fix" }))).toEqual([
      "loan_active_exists",
    ]);
  });
});
