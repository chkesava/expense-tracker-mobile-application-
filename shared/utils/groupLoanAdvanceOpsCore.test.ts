import { describe, expect, it } from "vitest";

import type { GroupFund, GroupFundEvent } from "../types/groupFund";
import type { GroupLoan } from "../types/groupFundLoan";
import { reconcileGroupFund } from "./groupFundMath";
import { emptyGroupFundTotals } from "./groupFundModel";
import {
  buildCreateGroupLoan,
  buildLoanRepayment,
  buildOpening,
  type CreateGroupLoanInput,
  type GroupFundWritePlan,
  type GroupFundWriteResult,
} from "./groupFundWrites";
import {
  planGroupLoanAdvanceOp,
  planToAdminOps,
  type GroupLoanAdvanceOpDocs,
  type GroupLoanAdvanceOpRequest,
} from "./groupLoanAdvanceOpsCore";
import { reconcileGroupLoan } from "./groupLoanMath";

/** Group Loan Phase 3B.1 — docs/GROUP_LOAN_PHASE_3B_1.md. */

const UID = "u1";
const NOW = new Date(2026, 3, 15, 12).getTime();
const ctx = (eventId = "ev1") => ({ uid: UID, nowMs: NOW, eventId });

function plan(result: GroupFundWriteResult): GroupFundWritePlan {
  if (!result.ok) throw new Error(`expected ok, got ${result.issues.join(",")}`);
  return result.plan;
}

const baseFund = (): GroupFund => ({
  id: "f1",
  name: "Dokra",
  status: "active",
  purposes: [{ id: "podupu", name: "Podupu", cadence: "monthly", expectedPerMember: 100 }],
  members: [
    { id: "m1", name: "Ravi" },
    { id: "m2", name: "Sita" },
  ],
  totals: emptyGroupFundTotals(),
  byPurpose: {},
  heldByAccount: {},
  version: 1,
});

const loanInput = (over: Partial<CreateGroupLoanInput> = {}): CreateGroupLoanInput => ({
  loanId: "L1",
  name: "SBI loan",
  mode: "total",
  groupPrincipal: 120_000,
  interestBearingPrincipal: 120_000,
  annualRatePct: 12,
  tenureMonths: 12,
  firstPeriod: "2026-01",
  memberIds: ["m1", "m2"],
  ...over,
});

type State = { fund: GroupFund; loans: Record<string, GroupLoan>; events: GroupFundEvent[]; balances: Record<string, number> };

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

/** Applies a plan the way Firestore would — the same helper groupLoanAccounting.test.ts uses. */
function apply(state: State, p: GroupFundWritePlan): State {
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
  const balances = { ...state.balances };
  for (const leg of p.balanceLegs) balances[leg.accountId] = Math.round(((balances[leg.accountId] ?? 0) + leg.amountDelta) * 100) / 100;
  return { fund: fund as unknown as GroupFund, loans, events: [...state.events, ...p.events], balances };
}
const step = (s: State, r: GroupFundWriteResult) => apply(s, plan(r));

function withLoanAndDues(): State {
  const s0: State = { fund: baseFund(), loans: {}, events: [], balances: { hdfc: 50_000 } };
  let s = step(s0, buildCreateGroupLoan(ctx("create"), s0.fund, loanInput()));
  s = step(s, buildOpening(ctx("open"), s.fund, { purposeId: "L1-loan", amount: 7000, date: "2026-01-01", accountId: "hdfc" }));
  return s;
}

function docsOf(s: State, over: Partial<GroupLoanAdvanceOpDocs> = {}): GroupLoanAdvanceOpDocs {
  return { fund: s.fund, loan: s.loans.L1, knownEvents: s.events, ...over };
}

describe("planGroupLoanAdvanceOp — repay_with_advance", () => {
  it("refuses a request with no advance (that belongs on the existing client path)", () => {
    const s = withLoanAndDues();
    const request: GroupLoanAdvanceOpRequest = {
      mode: "repay_with_advance",
      fundId: "f1",
      loanId: "L1",
      eventId: "r1",
      input: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc" },
    };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s), request);
    expect(result).toEqual({ ok: false, issues: ["advance_required"] });
  });

  it("builds the same plan buildLoanRepayment itself produces, one event, loan totals included", () => {
    const s = withLoanAndDues();
    const request: GroupLoanAdvanceOpRequest = {
      mode: "repay_with_advance",
      fundId: "f1",
      loanId: "L1",
      eventId: "r1",
      input: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc", advance: 3000 },
    };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s), request);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.primaryEventId).toBe("r1");
    expect(result.plan.fund.events).toHaveLength(1);
    expect(result.plan.fund.events[0]).toMatchObject({ kind: "payout", advanceAmount: 3000 });
    expect(result.plan.loan.increments).toEqual({
      "totals.principalRepaid": 8800,
      "totals.outstanding": -8800,
      "totals.interestPaid": 1200,
      "totals.advanced": 3000,
    });
    expect(result.plan.accountIds).toEqual(["hdfc"]);

    const after = apply(s, { ...result.plan.fund, loan: result.plan.loan });
    expect(reconcileGroupFund(after.fund, after.events)).toEqual([]);
    expect(reconcileGroupLoan(after.loans.L1, after.events)).toEqual([]);
  });

  it("refuses a fund/loan id the caller didn't actually read (ownership mismatch)", () => {
    const s = withLoanAndDues();
    const request: GroupLoanAdvanceOpRequest = {
      mode: "repay_with_advance",
      fundId: "someone-elses-fund",
      loanId: "L1",
      eventId: "r1",
      input: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc", advance: 3000 },
    };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s), request);
    expect(result).toEqual({ ok: false, issues: ["fund_not_found"] });
  });

  it("refuses a stale expectedLoanVersion rather than silently applying against newer data", () => {
    const s = withLoanAndDues();
    const request: GroupLoanAdvanceOpRequest = {
      mode: "repay_with_advance",
      fundId: "f1",
      loanId: "L1",
      eventId: "r1",
      input: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc", advance: 3000 },
      expectedLoanVersion: s.loans.L1.version! - 1,
    };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s), request);
    expect(result).toEqual({ ok: false, issues: ["loan_version_stale"] });
  });
});

describe("planGroupLoanAdvanceOp — reverse_repayment", () => {
  function repaid(): State {
    const s = withLoanAndDues();
    return step(
      s,
      buildLoanRepayment(ctx("r1"), s.fund, s.loans.L1, {
        amount: 10_000,
        principalPart: 8800,
        interestPart: 1200,
        date: "2026-01-25",
        accountId: "hdfc",
        advance: 3000,
      })
    );
  }

  it("refuses to reverse a repayment that never had an advance (that belongs on the existing client path)", () => {
    const s = withLoanAndDues();
    const s2 = step(
      s,
      buildLoanRepayment(ctx("plain"), s.fund, s.loans.L1, { amount: 7000, principalPart: 6000, interestPart: 1000, date: "2026-01-25", accountId: "hdfc" })
    );
    const target = s2.events.find((e) => e.id === "plain")!;
    const request: GroupLoanAdvanceOpRequest = { mode: "reverse_repayment", fundId: "f1", loanId: "L1", targetEventId: "plain", date: "2026-02-01" };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s2, { targetEvent: target }), request);
    expect(result).toEqual({ ok: false, issues: ["not_an_advance_repayment"] });
  });

  it("undoes the repayment and its advance together, reconciling cleanly", () => {
    const s = repaid();
    const target = s.events.find((e) => e.id === "r1")!;
    const request: GroupLoanAdvanceOpRequest = { mode: "reverse_repayment", fundId: "f1", loanId: "L1", targetEventId: "r1", date: "2026-02-01" };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s, { targetEvent: target }), request);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.primaryEventId).toBe("rev_r1");
    const after = apply(s, { ...result.plan.fund, loan: result.plan.loan });
    expect(after.loans.L1.totals).toMatchObject({ advanced: 0, principalRepaid: 0, interestPaid: 0 });
    expect(reconcileGroupFund(after.fund, after.events)).toEqual([]);
    expect(reconcileGroupLoan(after.loans.L1, after.events)).toEqual([]);
  });

  it("refuses when the target event doesn't exist", () => {
    const s = withLoanAndDues();
    const request: GroupLoanAdvanceOpRequest = { mode: "reverse_repayment", fundId: "f1", loanId: "L1", targetEventId: "nope", date: "2026-02-01" };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s, { targetEvent: null }), request);
    expect(result).toEqual({ ok: false, issues: ["target_event_not_found"] });
  });
});

describe("planGroupLoanAdvanceOp — correct_repayment", () => {
  function closedLoan(): State {
    let s = withLoanAndDues();
    s = step(s, buildOpening(ctx("open2"), s.fund, { purposeId: "L1-loan", amount: 123_000, date: "2026-01-01", accountId: "hdfc" }));
    s = step(
      s,
      buildLoanRepayment(ctx("rAll"), s.fund, s.loans.L1, { amount: 130_000, principalPart: 120_000, interestPart: 10_000, date: "2026-01-25", accountId: "hdfc" })
    );
    return s;
  }

  it("builds a reversal-plus-replacement plan that reconciles", () => {
    const s = closedLoan();
    const target = s.events.find((e) => e.id === "rAll")!;
    const request: GroupLoanAdvanceOpRequest = {
      mode: "correct_repayment",
      fundId: "f1",
      loanId: "L1",
      targetEventId: "rAll",
      date: "2026-03-01",
      replacement: { amount: 129_500, principalPart: 120_000, interestPart: 9500, date: "2026-01-25", accountId: "hdfc" },
    };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s, { targetEvent: target }), request);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.primaryEventId).toBe("fix_rAll");
    expect(result.plan.fund.events).toHaveLength(2); // the reversal + the replacement payout
    const after = apply(s, { ...result.plan.fund, loan: result.plan.loan });
    expect(reconcileGroupFund(after.fund, after.events)).toEqual([]);
    expect(reconcileGroupLoan(after.loans.L1, after.events)).toEqual([]);
  });
});

describe("planToAdminOps — create vs update dispatch", () => {
  it("creates new events/entries, updates the fund/loan/account", () => {
    const s = withLoanAndDues();
    const request: GroupLoanAdvanceOpRequest = {
      mode: "repay_with_advance",
      fundId: "f1",
      loanId: "L1",
      eventId: "r1",
      input: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc", advance: 3000 },
    };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s), request);
    if (!result.ok) throw new Error("expected ok");
    const accountInfo = new Map([["hdfc", { isCreditCard: false, oldBalance: 50_000, oldOutstanding: 0, needsInitialization: false, exists: true, balanceAsOfDate: null }]]);
    const ops = planToAdminOps(
      UID,
      result.plan,
      { increment: (n: number) => ({ __inc: n }), serverTimestamp: () => "STAMP" },
      accountInfo,
      "2026-01-25"
    );
    const byPath = new Map(ops.map((op) => [op.path, op.kind]));
    expect(byPath.get(`users/${UID}/groupFundEvents/r1`)).toBe("create");
    expect([...byPath.keys()].some((p) => p.includes("/accountEntries/"))).toBe(true);
    expect(byPath.get(`users/${UID}/groupFunds/f1`)).toBe("update");
    expect(byPath.get(`users/${UID}/groupFundLoans/L1`)).toBe("update");
    expect(byPath.get(`users/${UID}/accounts/hdfc`)).toBe("update");
  });
});
