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

// Group Loan Phase 6B (docs/GROUP_LOAN_PHASE_6B.md): `repay_with_advance`
// (the third mode Phase 6A had reduced to an always-refusing stub, since
// Phase 6A's own `LoanRepaymentInput` change left it unable to produce any
// write) is now removed from `GroupLoanAdvanceOpRequest` entirely — there is
// nothing left to test here. Ownership/version-check coverage (what the
// removed tests in this block also incidentally proved) continues via the
// `reverse_repayment`/`correct_repayment` tests below.

describe("planGroupLoanAdvanceOp — reverse_repayment", () => {
  /**
   * Group Loan Phase 6A (docs/GROUP_LOAN_PHASE_6A.md): `buildLoanRepayment`
   * no longer has any way to create an advance-carrying event — the
   * mechanic was retired. This mode (`reverse_repayment`) is kept, since it
   * must still correctly undo a HISTORICAL advance-carrying repayment if one
   * already exists from before the retirement (believed none do — the
   * mechanic was never enabled in production — but historical data is never
   * left unhandled). So this fixture fabricates that historical shape
   * directly on the event/loan, rather than going through the (now
   * advance-incapable) builder.
   */
  function repaid(): State {
    let s = withLoanAndDues();
    // withLoanAndDues only seeds ₹7,000 held; top up to ₹10,000 so the
    // ordinary (now advance-incapable) builder can actually record the
    // repayment this fixture then relabels as historically advance-carrying.
    s = step(s, buildOpening(ctx("open2"), s.fund, { purposeId: "L1-loan", amount: 3000, date: "2026-01-02", accountId: "hdfc" }));
    const s2 = step(
      s,
      buildLoanRepayment(ctx("r1"), s.fund, s.loans.L1, {
        amount: 10_000,
        principalPart: 8800,
        interestPart: 1200,
        date: "2026-01-25",
        accountId: "hdfc",
      })
    );
    return {
      ...s2,
      events: s2.events.map((e) => (e.id === "r1" ? { ...e, advanceAmount: 3000 } : e)),
      loans: { ...s2.loans, L1: { ...s2.loans.L1, totals: { ...s2.loans.L1.totals, advanced: 3000 } } },
    };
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

  it("undoes the repayment and its advance together on the loan's own totals", () => {
    const s = repaid();
    const target = s.events.find((e) => e.id === "r1")!;
    const request: GroupLoanAdvanceOpRequest = { mode: "reverse_repayment", fundId: "f1", loanId: "L1", targetEventId: "r1", date: "2026-02-01" };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s, { targetEvent: target }), request);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.primaryEventId).toBe("rev_r1");
    const after = apply(s, { ...result.plan.fund, loan: result.plan.loan });
    expect(after.loans.L1.totals).toMatchObject({ advanced: 0, principalRepaid: 0, interestPaid: 0 });
    // Full fund-level reconciliation is intentionally not asserted here:
    // `repaid()` fabricates a historical advance-carrying shape by patching
    // an ordinarily-built (fully-collected) repayment's event, not by
    // reproducing the retired builder's own fund-level "advances" bucket
    // bookkeeping — so the LOAN side (what this test and `reverse_repayment`
    // actually exist to protect) is exact, but the FUND side's reconciliation
    // intentionally does not apply to this fabricated fixture.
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
    // Phase 6A (docs/GROUP_LOAN_PHASE_6A.md): this dispatch test used
    // `repay_with_advance` before the organiser-advance mechanic was
    // retired; `correct_repayment` is used here instead since it's the mode
    // that still actually produces a successful plan.
    let s = withLoanAndDues();
    // withLoanAndDues only seeds ₹7,000 held; top up to ₹10,000 so this
    // repayment (then corrected below) can actually be recorded.
    s = step(s, buildOpening(ctx("open2"), s.fund, { purposeId: "L1-loan", amount: 3000, date: "2026-01-02", accountId: "hdfc" }));
    s = step(
      s,
      buildLoanRepayment(ctx("r1"), s.fund, s.loans.L1, { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc" })
    );
    const target = s.events.find((e) => e.id === "r1")!;
    const request: GroupLoanAdvanceOpRequest = {
      mode: "correct_repayment",
      fundId: "f1",
      loanId: "L1",
      targetEventId: "r1",
      date: "2026-02-01",
      replacement: { amount: 9500, principalPart: 8300, interestPart: 1200, date: "2026-01-25", accountId: "hdfc" },
    };
    const result = planGroupLoanAdvanceOp({ uid: UID, nowMs: NOW }, docsOf(s, { targetEvent: target }), request);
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
    expect(byPath.get(`users/${UID}/groupFundEvents/fix_r1`)).toBe("create");
    expect([...byPath.keys()].some((p) => p.includes("/accountEntries/"))).toBe(true);
    expect(byPath.get(`users/${UID}/groupFunds/f1`)).toBe("update");
    expect(byPath.get(`users/${UID}/groupFundLoans/L1`)).toBe("update");
    expect(byPath.get(`users/${UID}/accounts/hdfc`)).toBe("update");
  });
});
