import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { GROUP_FUND_EVENT_KINDS, GROUP_FUND_LOAN_EVENT_KINDS, type GroupFund, type GroupFundEvent } from "../types/groupFund";
import type { GroupLoan } from "../types/groupFundLoan";
import { rebuildGroupFundTotals, reconcileGroupFund } from "./groupFundMath";
import { emptyGroupFundTotals } from "./groupFundModel";
import {
  buildCloseGroupLoan,
  buildContribution,
  buildCreateGroupLoan,
  buildLoanDisbursement,
  buildLoanRepayment,
  buildLoanRepaymentCorrection,
  buildOpening,
  buildPayout,
  buildPurposeTransfer,
  buildReopenGroupLoan,
  buildReversal,
  type CreateGroupLoanInput,
  type GroupFundWritePlan,
  type GroupFundWriteResult,
} from "./groupFundWrites";
import { reconcileGroupLoan } from "./groupLoanMath";

/** Group Loan Phase 2.1 — docs/GROUP_LOAN_PHASE_2_1.md. */

const UID = "u1";
const NOW = new Date(2026, 3, 15, 12).getTime();
const ctx = (eventId = "ev1") => ({ uid: UID, nowMs: NOW, eventId });

function plan(result: GroupFundWriteResult): GroupFundWritePlan {
  if (!result.ok) throw new Error(`expected ok, got ${result.issues.join(",")}`);
  return result.plan;
}
const issuesOf = (result: GroupFundWriteResult) => (result.ok ? [] : result.issues);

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
  savingsPerMember: 100,
  ...over,
});

type State = { fund: GroupFund; loans: Record<string, GroupLoan>; events: GroupFundEvent[] };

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

/** Applies a plan the way Firestore would (fields, increments, versions, events, balances). */
function apply(state: State & { balances: Record<string, number> }, p: GroupFundWritePlan) {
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
type S = ReturnType<typeof apply>;
const step = (s: S, r: GroupFundWriteResult) => apply(s, plan(r));

function withLoan(): S {
  const s0: S = { fund: baseFund(), loans: {}, events: [], balances: { hdfc: 50_000 } };
  return step(s0, buildCreateGroupLoan(ctx("create"), s0.fund, loanInput()));
}

const pay = (s: S, id: string, memberId: string, amount: number, period = "2026-01") =>
  step(
    s,
    buildContribution(
      ctx(id),
      s.fund,
      { purposeId: "L1-loan", memberId, amount, date: `${period}-05`, period, accountId: "hdfc", loanId: "L1" },
      s.loans.L1
    )
  );

const disburse = (s: S, id: string, amount: number, over = {}) =>
  buildLoanDisbursement(ctx(id), s.fund, s.loans.L1, { amount, date: "2026-01-02", reference: "SBI/123", ...over });

const repay = (s: S, id: string, amount: number, principalPart: number, interestPart: number, over = {}) =>
  buildLoanRepayment(ctx(id), s.fund, s.loans.L1, { amount, principalPart, interestPart, date: "2026-01-25", accountId: "hdfc", ...over });

const undo = (s: S, id: string, loan: GroupLoan | null | undefined = s.loans.L1) =>
  buildReversal(ctx(`u-${id}`), s.fund, { target: s.events.find((e) => e.id === id)!, knownEvents: s.events, date: "2026-02-01", loan });

function reconciled(s: S, loanId = "L1") {
  expect(reconcileGroupFund(s.fund, s.events)).toEqual([]);
  expect(reconcileGroupLoan(s.loans[loanId], s.events)).toEqual([]);
  expect(s.fund.totals.held).toBeGreaterThanOrEqual(0);
  for (const t of Object.values(s.fund.byPurpose)) expect(t.held).toBeGreaterThanOrEqual(0);
}

// ---------------------------------------------------------------------------

describe("loan event kinds are deployed (Phase 3A)", () => {
  const rules = readFileSync("firestore.rules", "utf8");
  const section = rules.slice(rules.indexOf("SPENDLY-684 Group Funds (epic SPENDLY-678)"), rules.indexOf("function investmentWellFormed("));

  it("are part of the deployed kind list, and the deployed rules accept them", () => {
    for (const kind of GROUP_FUND_LOAN_EVENT_KINDS) {
      expect(GROUP_FUND_EVENT_KINDS as readonly string[]).toContain(kind);
      expect(section).toContain(`'${kind}'`);
    }
    // Phase 3A.2: disbursement writes no accountEntries row, so its source is
    // no longer part of the deployed allowlist (docs/GROUP_LOAN_PHASE_3A_2.md).
    expect(section).not.toContain("'group_fund_loan_disbursement'");
  });
});

describe("buildLoanDisbursement", () => {
  it("raises held in the proceeds purpose as a loan-tracking fact — never a personal account credit", () => {
    const s = withLoan();
    const p = plan(disburse(s, "d1", 120_000));
    expect(p.events).toHaveLength(1);
    expect(p.events[0]).toMatchObject({
      id: "d1",
      kind: "loan_disbursement",
      purposeId: "L1-prc",
      loanId: "L1",
      amount: 120_000,
      reference: "SBI/123",
    });
    expect(p.events[0]).not.toHaveProperty("memberId");
    // Phase 3A.2: never a real account leg, and never classified as income —
    // the bank's money may never have reached a tracked personal account.
    expect(p.events[0]).not.toHaveProperty("accountId");
    expect(p.events[0]).not.toHaveProperty("accountEntryIds");
    expect(p.accountEntries).toEqual([]);
    expect(p.balanceLegs).toEqual([]);
    expect(p.increments).toEqual({
      "totals.loanDisbursed": 120_000,
      "byPurpose.L1-prc.loanDisbursed": 120_000,
      "totals.held": 120_000,
      "byPurpose.L1-prc.held": 120_000,
    });
    expect(p.increments).not.toHaveProperty("heldByAccount.hdfc");
    expect(p.increments).not.toHaveProperty("totals.contributions");
    expect(p.loan).toEqual({
      loanId: "L1",
      mode: "update",
      fields: { lastEventId: "d1" },
      increments: { "totals.disbursedPrincipal": 120_000 },
      version: { kind: "expect", next: 2 },
    });
    const after = apply(s, p);
    // No personal account balance moves — the organiser's hdfc balance (50,000
    // at the start of withLoan()) is exactly unchanged by a disbursement.
    expect(after.balances.hdfc).toBe(50_000);
    expect(after.fund.totals.held).toBe(120_000);
    expect(after.fund.heldByAccount).toEqual({});
    reconciled(after);
  });

  it("may be less than the sanctioned principal; the loan's principal is unchanged", () => {
    const s = step(withLoan(), disburse(withLoan(), "d1", 100_000));
    expect(s.loans.L1.totals).toMatchObject({ disbursedPrincipal: 100_000, outstanding: 120_000 });
    expect(s.loans.L1.interestBearingPrincipal).toBe(120_000);
    reconciled(s);
  });

  it("refuses a second disbursement and more than the principal", () => {
    const s = step(withLoan(), disburse(withLoan(), "d1", 100_000));
    expect(issuesOf(disburse(s, "d2", 20_000))).toEqual(["loan_already_disbursed"]);
    expect(issuesOf(disburse(withLoan(), "d1", 120_000.01))).toEqual(["exceeds_principal"]);
    expect(issuesOf(disburse(withLoan(), "d1", 0))).toEqual(["amount_not_positive"]);
  });

  it("is never assumed: a new loan has nothing disbursed and holds nothing", () => {
    const s = withLoan();
    expect(s.loans.L1.totals.disbursedPrincipal).toBeUndefined();
    expect(s.fund.totals.held).toBe(0);
    expect(s.events).toEqual([]);
  });

  it("can be undone exactly (and then recorded correctly), but not after the proceeds were handed out", () => {
    let s = step(withLoan(), disburse(withLoan(), "d1", 100_000));
    const u = plan(undo(s, "d1"));
    // Nothing to reverse on a real account — the original wrote no entry.
    expect(u.accountEntries).toEqual([]);
    expect(u.loan!.increments).toEqual({ "totals.disbursedPrincipal": -100_000 });
    s = apply(s, u);
    expect(s.balances.hdfc).toBe(50_000);
    reconciled(s);
    s = step(s, disburse(s, "d2", 110_000));
    expect(s.loans.L1.totals.disbursedPrincipal).toBe(110_000);
    reconciled(s);
    // Handed out to members: the proceeds purpose no longer holds it.
    s = step(s, buildPayout(ctx("out"), s.fund, { purposeId: "L1-prc", amount: 110_000, date: "2026-01-03", accountId: "hdfc", recipient: "Members" }));
    expect(issuesOf(undo(s, "d2"))).toEqual(["exceeds_held"]);
  });

  it("proceeds hold only the bank's money: no dues, openings or transfers in", () => {
    const s = step(withLoan(), disburse(withLoan(), "d1", 120_000));
    expect(
      issuesOf(buildContribution(ctx(), s.fund, { purposeId: "L1-prc", memberId: "m1", amount: 10, date: "2026-01-05", accountId: "hdfc" }, s.loans.L1))
    ).toEqual(["loan_proceeds_bank_only"]);
    expect(issuesOf(buildOpening(ctx(), s.fund, { purposeId: "L1-prc", amount: 10, date: "2026-01-05" }))).toEqual(["loan_proceeds_bank_only"]);
    // Handing proceeds out is an ordinary payout (not a loan repayment).
    const out = plan(buildPayout(ctx("out"), s.fund, { purposeId: "L1-prc", amount: 60_000, date: "2026-01-03", accountId: "hdfc", recipient: "Ravi" }));
    expect(out.events[0]).not.toHaveProperty("loanId");
    expect(out.loan).toBeUndefined();
  });
});

// Group Loan Phase 6A (docs/GROUP_LOAN_PHASE_6A.md): the organiser-advance
// mechanic — a repayment carrying `advance`, and `buildAdvanceReimbursement`
// paying it back — was retired, following Phase 5F's finding that it created
// a personal lending relationship the organiser should never have to carry.
// `LoanRepaymentInput` no longer has an `advance` field and
// `buildAdvanceReimbursement` no longer exists, so the tests this block used
// to hold (an advance covering a shortfall, its reimbursement, reversing a
// repayment-with-advance) are gone with the capability they tested. The one
// test that remains relevant — a repayment can never exceed what the group
// actually holds — is kept below, renamed.
describe("a repayment cannot exceed the group's actual held balance (Phase 6A)", () => {
  /** Members paid ₹7,000 into the repayment purpose — short of the ₹10,000 repayment below. */
  const collected = () => pay(pay(withLoan(), "c1", "m1", 3500), "c2", "m2", 3500);

  it("insufficient member collections can't be paid out, and there is no way to cover the shortfall from the organiser's own money", () => {
    expect(issuesOf(repay(collected(), "r1", 10_000, 8800, 1200))).toEqual(["exceeds_held"]);
  });
});

describe("corrections after closure", () => {
  /** L1 repaid in one go from money already held, then closed. */
  function closedL1(): S {
    let s = withLoan();
    s = step(s, buildOpening(ctx("open"), s.fund, { purposeId: "L1-loan", amount: 130_000, date: "2026-01-01", accountId: "hdfc" }));
    s = step(s, repay(s, "rAll", 126_000, 120_000, 6000));
    return step(s, buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
  }
  const correct = (s: S, replacement: { amount: number; principalPart: number; interestPart: number }) =>
    buildLoanRepaymentCorrection(ctx("fix"), s.fund, s.loans.L1, {
      target: s.events.find((e) => e.id === "rAll")!,
      knownEvents: s.events,
      date: "2026-05-02",
      replacement: { ...replacement, date: "2026-01-25", accountId: "hdfc", note: "Bank charged less interest" },
    });

  it("a plain undo of a closed loan's repayment is still refused (it would silently reopen it)", () => {
    expect(issuesOf(undo(closedL1(), "rAll"))).toEqual(["loan_closed"]);
  });

  it("corrects the interest on a closed loan in one plan; the loan stays closed and fully repaid", () => {
    const s = closedL1();
    const p = plan(correct(s, { amount: 125_500, principalPart: 120_000, interestPart: 5500 }));
    expect(p.events.map((e) => [e.id, e.kind])).toEqual([
      ["rev_rAll", "reversal"],
      ["fix", "payout"],
    ]);
    expect(p.events[0]).toMatchObject({ reversalOf: "rAll", loanId: "L1", principalPart: 120_000, interestPart: 6000 });
    expect(p.events[1]).toMatchObject({ loanId: "L1", principalPart: 120_000, interestPart: 5500 });
    expect(p.accountEntries.map((e) => [e.id, e.direction, e.amount])).toEqual([
      ["gf_rev_rAll", "credit", 126_000],
      ["gf_fix", "debit", 125_500],
    ]);
    expect(p.fields).not.toHaveProperty("activeLoanId");
    expect(p.loan!.increments).toEqual({ "totals.interestPaid": -500 });
    const after = apply(s, p);
    expect(after.loans.L1).toMatchObject({ status: "closed", totals: { principalRepaid: 120_000, interestPaid: 5500, outstanding: 0 } });
    reconciled(after);
  });

  it("works while a second loan is active, without touching it", () => {
    let s = closedL1();
    s = step(s, buildCreateGroupLoan(ctx("create2"), s.fund, loanInput({ loanId: "L2", name: "Canara loan", firstPeriod: "2026-06" })));
    expect(s.fund.activeLoanId).toBe("L2");
    const p = plan(correct(s, { amount: 125_500, principalPart: 120_000, interestPart: 5500 }));
    expect(p.loan!.loanId).toBe("L1");
    const after = apply(s, p);
    expect(after.fund.activeLoanId).toBe("L2");
    expect(after.loans.L2).toEqual(s.loans.L2);
    reconciled(after);
  });

  it("a correction that changes a closed loan's principal needs an explicit reopen, which never overrides another loan", () => {
    let s = closedL1();
    expect(issuesOf(correct(s, { amount: 120_000, principalPart: 114_000, interestPart: 6000 }))).toEqual(["loan_correction_invalid"]);
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: false, reason: "Bounced payment" }))).toEqual(["approval_required"]);
    const withL2 = step(s, buildCreateGroupLoan(ctx("create2"), s.fund, loanInput({ loanId: "L2", name: "Canara loan", firstPeriod: "2026-06" })));
    expect(issuesOf(buildReopenGroupLoan(ctx(), withL2.fund, withL2.loans.L1, { approved: true, reason: "Bounced payment" }))).toEqual([
      "loan_active_exists",
    ]);

    const reopen = plan(buildReopenGroupLoan(ctx("reopen"), s.fund, s.loans.L1, { approved: true, reason: "Bounced payment" }));
    expect(reopen.fields.activeLoanId).toBe("L1");
    expect(reopen.loan!.fields).toEqual({
      status: "active",
      reopenedAtMs: NOW,
      reopenHistory: [{ atMs: NOW, by: UID, reason: "Bounced payment" }],
    });
    s = apply(s, reopen);
    expect(s.fund.purposes.find((p) => p.id === "L1-loan")!.archived).toBeUndefined();
    // Now the plain undo works, and the loan shows principal outstanding again.
    s = step(s, undo(s, "rAll"));
    expect(s.loans.L1.totals).toMatchObject({ outstanding: 120_000, principalRepaid: 0 });
    reconciled(s);
  });

  it("refuses correcting an already-undone repayment, or a repayment of another loan", () => {
    let s = withLoan();
    s = step(s, buildOpening(ctx("open"), s.fund, { purposeId: "L1-loan", amount: 20_000, date: "2026-01-01", accountId: "hdfc" }));
    s = step(s, repay(s, "rAll", 10_000, 9000, 1000));
    s = step(s, undo(s, "rAll"));
    expect(issuesOf(correct(s, { amount: 10_000, principalPart: 9000, interestPart: 1000 }))).toEqual(["already_reversed"]);
    const other = { ...s.loans.L1, id: "L9" };
    expect(
      issuesOf(
        buildLoanRepaymentCorrection(ctx("fix"), s.fund, other, {
          target: s.events.find((e) => e.id === "rAll")!,
          knownEvents: s.events,
          date: "2026-05-02",
          replacement: { amount: 1, principalPart: 1, interestPart: 0, date: "2026-01-25", accountId: "hdfc" },
        })
      )
    ).toEqual(["loan_unknown"]);
  });
});

describe("purpose transfers touching a loan", () => {
  function funded(): S {
    let s = step(withLoan(), disburse(withLoan(), "d1", 120_000));
    s = pay(s, "c1", "m1", 3000);
    s = step(s, buildContribution(ctx("sv"), s.fund, { purposeId: "L1-sav", memberId: "m1", amount: 100, date: "2026-01-05", accountId: "hdfc" }, s.loans.L1));
    return step(s, buildContribution(ctx("pd"), s.fund, { purposeId: "podupu", memberId: "m1", amount: 100, date: "2026-01-05", accountId: "hdfc" }));
  }
  const move = (s: S, from: string, to: string, over = {}) =>
    buildPurposeTransfer(ctx("t1"), s.fund, { fromPurposeId: from, toPurposeId: to, amount: 50, date: "2026-01-20", ...over });

  it("need explicit authorisation and a reason, kept in the event history", () => {
    const s = funded();
    expect(issuesOf(move(s, "L1-loan", "podupu"))).toEqual(["transfer_reason_required"]);
    expect(issuesOf(move(s, "L1-loan", "podupu", { authorised: true }))).toEqual(["transfer_reason_required"]);
    expect(issuesOf(move(s, "L1-loan", "podupu", { note: "why" }))).toEqual(["transfer_reason_required"]);
    const p = plan(move(s, "L1-sav", "L1-loan", { authorised: true, note: "Members agreed to use savings for the March shortfall" }));
    expect(p.events.map((e) => [e.kind, e.purposeId, e.note])).toEqual([
      ["transfer_out", "L1-sav", "Members agreed to use savings for the March shortfall"],
      ["transfer_in", "L1-loan", "Members agreed to use savings for the March shortfall"],
    ]);
    // Moving money into the repayment purpose doesn't touch the loan's principal.
    expect(p.loan).toBeUndefined();
    expect(plan(move(s, "L1-prc", "L1-loan", { authorised: true, note: "Use spare proceeds" })).loan).toBeUndefined();
  });

  it("can never move money into proceeds", () => {
    const s = funded();
    expect(issuesOf(move(s, "podupu", "L1-prc", { authorised: true, note: "x" }))).toEqual(["loan_transfer_not_allowed"]);
    expect(issuesOf(move(s, "L1-loan", "L1-prc", { authorised: true, note: "x" }))).toEqual(["loan_transfer_not_allowed"]);
  });

  it("ordinary transfers are unchanged", () => {
    let s = funded();
    s = step(s, buildOpening(ctx("o2"), s.fund, { purposeId: "podupu", amount: 500, date: "2026-01-01" }));
    const fund = { ...s.fund, purposes: [...s.fund.purposes, { id: "other", name: "Other", cadence: "adhoc" as const }] };
    const plain = plan(buildPurposeTransfer(ctx("t2"), fund, { fromPurposeId: "podupu", toPurposeId: "other", amount: 50, date: "2026-01-20" }));
    const flagged = plan(
      buildPurposeTransfer(ctx("t2"), fund, { fromPurposeId: "podupu", toPurposeId: "other", amount: 50, date: "2026-01-20", authorised: true })
    );
    expect(flagged).toEqual(plain);
  });
});

describe("non-loan regression", () => {
  it("a fund without a loan never gains the optional buckets", () => {
    let s: S = { fund: baseFund(), loans: {}, events: [], balances: {} };
    s = step(s, buildContribution(ctx("c1"), s.fund, { purposeId: "podupu", memberId: "m1", amount: 100, date: "2026-01-05", accountId: "hdfc" }));
    s = step(s, buildPayout(ctx("p1"), s.fund, { purposeId: "podupu", amount: 40, date: "2026-01-06", accountId: "hdfc" }));
    s = step(s, undo(s, "p1", undefined));
    const rebuilt = rebuildGroupFundTotals(s.events);
    expect(Object.keys(rebuilt.totals).sort()).toEqual(Object.keys(emptyGroupFundTotals()).sort());
    expect(rebuilt.totals).toEqual({ ...emptyGroupFundTotals(), contributions: 100, held: 100 });
    expect(reconcileGroupFund(s.fund, s.events)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Group Loan Phase 5B — targeted additions. The chained close → reopen →
// correct scenario, and "a correction that changes a closed loan's principal
// needs an explicit reopen" (above, "corrections after closure"), were
// already covered before this phase — these tests fill the specific gaps the
// Phase 5A audit named: reopen reason validation, and what a retry/duplicate
// submission actually looks like at this pure-function layer. (Phase 5B's own
// "multiple advances then a single reimbursement" block was removed in Phase
// 6A along with the organiser-advance mechanic it tested — see
// docs/GROUP_LOAN_PHASE_6A.md.)
// ---------------------------------------------------------------------------

describe("Phase 5B: reopen reason validation", () => {
  function closedL1(): S {
    let s = withLoan();
    s = step(s, buildOpening(ctx("open"), s.fund, { purposeId: "L1-loan", amount: 130_000, date: "2026-01-01", accountId: "hdfc" }));
    s = step(s, repay(s, "rAll", 126_000, 120_000, 6000));
    return step(s, buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
  }

  it("refuses a missing, empty or whitespace-only reason", () => {
    const s = closedL1();
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: true, reason: "" }))).toEqual(["reason_required"]);
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: true, reason: "   " }))).toEqual(["reason_required"]);
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: true, reason: undefined as unknown as string }))).toEqual([
      "reason_required",
    ]);
  });

  it("accepts a reason at exactly the 500-char limit, refuses one character over", () => {
    const s = closedL1();
    const atLimit = "x".repeat(500);
    const overLimit = "x".repeat(501);
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: true, reason: atLimit }))).toEqual([]);
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: true, reason: overLimit }))).toEqual(["note_too_long"]);
  });

  it("trims surrounding whitespace before checking emptiness and length", () => {
    const s = closedL1();
    expect(issuesOf(buildReopenGroupLoan(ctx(), s.fund, s.loans.L1, { approved: true, reason: "  Bounced payment  " }))).toEqual([]);
    const plan1 = plan(buildReopenGroupLoan(ctx("reopen"), s.fund, s.loans.L1, { approved: true, reason: "  Bounced payment  " }));
    expect(plan1.loan!.fields).toMatchObject({ reopenHistory: [{ atMs: NOW, by: UID, reason: "Bounced payment" }] });
  });
});

describe("Phase 5B: duplicate submissions and stale versions (pure-function layer)", () => {
  /**
   * These builders are pure: calling one twice with the exact same inputs
   * produces the exact same plan, including the exact same proposed
   * `version.next`. That sameness is precisely why a real retry is safe:
   * the first attempt's commit advances the document's actual stored
   * version in Firestore, so a second attempt built from the same
   * (now-stale) in-memory `loan`/`fund` proposes a `version.next` the
   * database no longer expects, and Firestore's own precondition check
   * (not this function) rejects it. This test demonstrates the premise
   * that guarantee rests on, not the Firestore enforcement itself (which
   * has no pure-function equivalent to call here).
   */
  it("buildCloseGroupLoan: two calls against the same unmodified loan propose the identical plan", () => {
    const s = (() => {
      let x = withLoan();
      x = step(x, buildOpening(ctx("open"), x.fund, { purposeId: "L1-loan", amount: 130_000, date: "2026-01-01", accountId: "hdfc" }));
      return step(x, repay(x, "rAll", 126_000, 120_000, 6000));
    })();
    const first = plan(buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
    const retry = plan(buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
    expect(retry).toEqual(first);
    expect(retry.loan!.version).toEqual({ kind: "expect", next: (s.loans.L1.version ?? 0) + 1 });
  });

  it("buildReopenGroupLoan: a retry from stale state proposes the same version.next the first attempt did", () => {
    let s = withLoan();
    s = step(s, buildOpening(ctx("open"), s.fund, { purposeId: "L1-loan", amount: 130_000, date: "2026-01-01", accountId: "hdfc" }));
    s = step(s, repay(s, "rAll", 126_000, 120_000, 6000));
    s = step(s, buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
    const staleLoan = s.loans.L1; // the client's own in-memory copy, never re-fetched
    const first = plan(buildReopenGroupLoan(ctx("reopen"), s.fund, staleLoan, { approved: true, reason: "Bounced payment" }));
    // The client applies the first attempt locally (simulating a successful
    // commit this device didn't get the ack for) ...
    const applied = apply(s, first);
    // ... but a naive retry still holding the pre-commit `staleLoan` would
    // propose the exact same version.next — which Firestore would now reject,
    // since the real document is already one version ahead.
    const retry = plan(buildReopenGroupLoan(ctx("reopen"), s.fund, staleLoan, { approved: true, reason: "Bounced payment" }));
    expect(retry.loan!.version).toEqual(first.loan!.version);
    expect(applied.loans.L1.version).not.toBe((retry.loan!.version as { next: number }).next - 1);
    expect(applied.loans.L1.version).toBe((retry.loan!.version as { next: number }).next);
  });
});
