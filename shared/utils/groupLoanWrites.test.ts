import { describe, expect, it } from "vitest";

import type { GroupFund, GroupFundEvent } from "../types/groupFund";
import type { GroupLoan } from "../types/groupFundLoan";
import type { MutationOp } from "../types/mutations";
import { reconcileGroupFund } from "./groupFundMath";
import { emptyGroupFundTotals } from "./groupFundModel";
import {
  buildBackfillContribution,
  buildCloseGroupLoan,
  buildContribution,
  buildCreateGroupLoan,
  buildEditGroupFund,
  buildLoanAllocationChange,
  buildLoanRepayment,
  buildOpening,
  buildPastPayout,
  buildPayout,
  buildReversal,
  groupFundWritePlanToOps,
  type CreateGroupLoanInput,
  type GroupFundWritePlan,
  type GroupFundWriteResult,
} from "./groupFundWrites";
import {
  memberDuesFor,
  projectGroupLoanSchedule,
  rebuildGroupLoanTotals,
  reconcileGroupLoan,
} from "./groupLoanMath";

const UID = "u1";
/** 15 April 2026, local time: "this month" is 2026-04 for allocation changes. */
const NOW = new Date(2026, 3, 15, 12).getTime();
const ctx = (eventId = "ev1", nowMs = NOW) => ({ uid: UID, nowMs, eventId });
const TS = { __ts: true };
const sentinels = { serverTimestamp: () => TS, increment: (n: number) => ({ __inc: n }) };

function plan(result: GroupFundWriteResult): GroupFundWritePlan {
  if (!result.ok) throw new Error(`expected ok, got ${result.issues.join(",")}`);
  return result.plan;
}
const issuesOf = (result: GroupFundWriteResult) => (result.ok ? [] : result.issues);
function dataOf(op: MutationOp | undefined): Record<string, unknown> {
  if (!op || op.op === "delete") throw new Error("expected a set or update op");
  return op.data as Record<string, unknown>;
}

const baseFund = (): GroupFund => ({
  id: "f1",
  name: "Dokra",
  status: "active",
  purposes: [{ id: "podupu", name: "Podupu", cadence: "monthly", expectedPerMember: 100 }],
  members: [
    { id: "m1", name: "Ravi" },
    { id: "m2", name: "Sita" },
    { id: "m3", name: "Anu" },
    { id: "gone", name: "Gone", archived: true },
    { id: "later", name: "Later", joinedPeriod: "2026-06" },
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
  memberIds: ["m3", "m1", "m2"],
  savingsPerMember: 100,
  ...over,
});

type State = { fund: GroupFund; loans: Record<string, GroupLoan>; events: GroupFundEvent[] };

function setPath(target: Record<string, unknown>, path: string, update: (v: number) => number) {
  const parts = path.split(".");
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    cursor[part] = (cursor[part] as Record<string, unknown>) ?? {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1];
  cursor[last] = update((cursor[last] as number) ?? 0);
}

/** Applies a plan the way Firestore would: fund + loan fields, increments, versions, events. */
function apply(state: State, p: GroupFundWritePlan): State {
  const fund = structuredClone(state.fund) as unknown as Record<string, unknown>;
  if (p.mode !== "none") {
    for (const [path, delta] of Object.entries(p.increments)) {
      setPath(fund, path, (v) => Math.round((v + delta) * 100) / 100);
    }
    Object.assign(fund, p.fields);
    fund.version = p.version.kind === "increment" ? ((fund.version as number) ?? 0) + 1 : p.version.next;
  }
  const loans = structuredClone(state.loans);
  if (p.loan) {
    if (p.loan.mode === "create") {
      loans[p.loan.loanId] = { ...(p.loan.fields as Omit<GroupLoan, "id">), id: p.loan.loanId };
    } else {
      const loan = loans[p.loan.loanId] as unknown as Record<string, unknown>;
      for (const [path, delta] of Object.entries(p.loan.increments)) {
        setPath(loan, path, (v) => Math.round((v + delta) * 100) / 100);
      }
      Object.assign(loan, p.loan.fields);
      loan.version = p.loan.version.kind === "increment" ? ((loan.version as number) ?? 0) + 1 : p.loan.version.next;
    }
  }
  return { fund: fund as unknown as GroupFund, loans, events: [...state.events, ...p.events] };
}

const start = (): State => ({ fund: baseFund(), loans: {}, events: [] });
const step = (s: State, r: GroupFundWriteResult) => apply(s, plan(r));

function withLoan(over: Partial<CreateGroupLoanInput> = {}): State {
  return step(start(), buildCreateGroupLoan(ctx("create"), baseFund(), loanInput(over)));
}

const dues = (s: State, eventId: string, memberId: string, amount: number, period = "2026-01", over = {}) =>
  buildContribution(
    ctx(eventId),
    s.fund,
    { purposeId: "L1-loan", memberId, amount, date: `${period}-05`, period, accountId: "hdfc", loanId: "L1", ...over },
    s.loans.L1
  );

/** Every member pays their full share for `period`. */
function collectMonth(s: State, period: string): State {
  const d = memberDuesFor(s.loans.L1, period)!;
  for (const [memberId, amount] of Object.entries(d.dues)) s = step(s, dues(s, `c-${period}-${memberId}`, memberId, amount, period));
  return s;
}

const repay = (s: State, eventId: string, amount: number, principalPart: number, interestPart: number, over = {}) =>
  buildLoanRepayment(ctx(eventId), s.fund, s.loans.L1, {
    amount,
    principalPart,
    interestPart,
    date: "2026-01-25",
    accountId: "hdfc",
    recipient: "SBI",
    ...over,
  });

// ---------------------------------------------------------------------------

describe("buildCreateGroupLoan", () => {
  it("freezes the schedule, writes the first allocation, adds the purposes and points the fund at the loan", () => {
    const p = plan(buildCreateGroupLoan(ctx("create"), baseFund(), loanInput()));
    expect(p.mode).toBe("update");
    expect(p.version).toEqual({ kind: "expect", next: 2 });
    expect(p.fields.activeLoanId).toBe("L1");
    expect(p.fields.purposes).toEqual([
      { id: "podupu", name: "Podupu", cadence: "monthly", expectedPerMember: 100 },
      { id: "L1-prc", name: "SBI loan proceeds", cadence: "adhoc", loanId: "L1", loanRole: "proceeds" },
      { id: "L1-loan", name: "SBI loan", cadence: "monthly", loanId: "L1", loanRole: "repayment" },
      { id: "L1-sav", name: "SBI loan savings", cadence: "monthly", loanId: "L1", loanRole: "savings" },
    ]);
    const projection = projectGroupLoanSchedule({ principal: 120_000, annualRatePct: 12, tenureMonths: 12, firstPeriod: "2026-01" });
    if (!projection.ok) throw new Error("projection");
    expect(p.loan).toEqual({
      loanId: "L1",
      mode: "create",
      increments: {},
      version: { kind: "expect", next: 1 },
      fields: {
        fundId: "f1",
        name: "SBI loan",
        schemaVersion: 1,
        purposeId: "L1-loan",
        savingsPurposeId: "L1-sav",
        proceedsPurposeId: "L1-prc",
        status: "active",
        mode: "total",
        sanctionedPrincipal: 120_000,
        interestBearingPrincipal: 120_000,
        annualRatePct: 12,
        tenureMonths: 12,
        firstPeriod: "2026-01",
        method: "reducing_monthly",
        calcVersion: 1,
        installment: projection.projection.installment,
        schedule: projection.projection.rows,
        allocations: [
          { effectivePeriod: "2026-01", memberIds: ["m1", "m2", "m3"], savingsPerMember: 100, approvedAtMs: NOW, approvedBy: UID },
        ],
        totals: { principalRepaid: 0, interestPaid: 0, outstanding: 120_000 },
        version: 1,
        createdAtMs: NOW,
      },
    });
  });

  it("assumes no disbursement and moves no money", () => {
    const p = plan(buildCreateGroupLoan(ctx("create"), baseFund(), loanInput()));
    expect(p.events).toEqual([]);
    expect(p.accountEntries).toEqual([]);
    expect(p.balanceLegs).toEqual([]);
    expect(p.increments).toEqual({});
    const ops = groupFundWritePlanToOps(UID, p, sentinels);
    expect(ops.map((o) => [o.op, o.ref.path])).toEqual([
      ["update", "users/u1/groupFunds/f1"],
      ["set", "users/u1/groupFundLoans/L1"],
    ]);
    expect(dataOf(ops[0])).not.toHaveProperty("totals.held");
    expect(dataOf(ops[1])).toMatchObject({ createdAt: TS, updatedAt: TS });
  });

  it("per member mode: principal is per member × participants", () => {
    const p = plan(buildCreateGroupLoan(ctx(), baseFund(), loanInput({ mode: "per_member", groupPrincipal: undefined, principalPerMember: 40_000 })));
    expect(p.loan!.fields).toMatchObject({ mode: "per_member", principalPerMember: 40_000, sanctionedPrincipal: 120_000, interestBearingPrincipal: 120_000 });
  });

  it("no savings purpose unless savings are set", () => {
    const p = plan(buildCreateGroupLoan(ctx(), baseFund(), loanInput({ savingsPerMember: undefined })));
    expect((p.fields.purposes as { id: string }[]).map((x) => x.id)).toEqual(["podupu", "L1-prc", "L1-loan"]);
    expect(p.loan!.fields).not.toHaveProperty("savingsPurposeId");
  });

  it("refuses invalid terms, members and ids", () => {
    const issues = (over: Partial<CreateGroupLoanInput>, fund = baseFund()) =>
      issuesOf(buildCreateGroupLoan(ctx(), fund, loanInput(over)));
    expect(issues({ annualRatePct: 40, tenureMonths: 0 })).toEqual(expect.arrayContaining(["rate_invalid", "tenure_invalid"]));
    expect(issues({ groupPrincipal: 0 })).toEqual(["principal_not_positive"]);
    expect(issues({ memberIds: [] })).toEqual(expect.arrayContaining(["participants_invalid", "members_required"]));
    expect(issues({ memberIds: ["m1", "zz"] })).toEqual(["member_unknown"]);
    expect(issues({ memberIds: ["m1", "gone"] })).toEqual(["member_archived"]);
    expect(issues({ memberIds: ["m1", "later"] })).toEqual(["member_not_owing"]);
    expect(issues({ memberIds: ["m1", "m1"] })).toEqual(["member_duplicate"]);
    expect(issues({ name: "" })).toEqual(["name_required"]);
    expect(issues({ name: "Podupu" })).toEqual(["purpose_duplicate"]);
    expect(issues({ savingsPerMember: -5 })).toEqual(["savings_invalid"]);
    expect(issues({ loanId: "a.b" })).toEqual(["id_invalid"]);
    expect(issues({ loanId: "x".repeat(57) })).toEqual(["id_invalid"]);
    expect(issues({}, { ...baseFund(), status: "archived" })).toEqual(["fund_archived"]);
    const full = { ...baseFund(), purposes: Array.from({ length: 19 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, cadence: "adhoc" as const })) };
    expect(issues({}, full)).toEqual(["too_many_purposes"]);
  });

  it("refuses a second active loan, and never overwrites an existing loan", () => {
    const s = withLoan();
    expect(issuesOf(buildCreateGroupLoan(ctx(), s.fund, loanInput({ loanId: "L2" })))).toEqual(["loan_active_exists"]);
    // A retry of the same create after it landed: refused, never re-created.
    expect(issuesOf(buildCreateGroupLoan(ctx(), { ...s.fund, activeLoanId: null }, loanInput()))).toEqual(["loan_exists"]);
  });
});

describe("loan dues (buildContribution with loanId)", () => {
  it("a full contribution credits the account and never touches the loan's principal", () => {
    const s = withLoan();
    const share = memberDuesFor(s.loans.L1, "2026-01")!.dues.m1;
    const p = plan(dues(s, "c1", "m1", share));
    expect(p.events[0]).toMatchObject({ kind: "contribution", loanId: "L1", memberId: "m1", purposeId: "L1-loan", period: "2026-01", amount: share });
    expect(p.accountEntries).toEqual([expect.objectContaining({ direction: "credit", accountId: "hdfc", amount: share })]);
    expect(p.increments).toMatchObject({ "totals.held": share, "byPurpose.L1-loan.held": share, "heldByAccount.hdfc": share });
    expect(p.loan).toBeUndefined();
  });

  it("partial and multiple payments by one member in a month are all accepted", () => {
    let s = withLoan();
    s = step(s, dues(s, "c1", "m1", 1000));
    s = step(s, dues(s, "c2", "m1", 500));
    s = step(s, dues(s, "c3", "m1", 2000.5));
    expect(s.fund.byPurpose["L1-loan"].held).toBe(3500.5);
    expect(s.loans.L1.totals).toEqual({ principalRepaid: 0, interestPaid: 0, outstanding: 120_000 });
  });

  it("refuses members outside the month's allocation, months outside the schedule and missing links", () => {
    const s = withLoan({ memberIds: ["m1", "m2"] });
    expect(issuesOf(dues(s, "x", "m3", 100))).toEqual(["member_not_in_allocation"]);
    expect(issuesOf(dues(s, "x", "zz", 100))).toEqual(["member_unknown"]);
    expect(issuesOf(dues(s, "x", "m1", 100, "2025-12"))).toEqual(["loan_period_outside_schedule"]);
    expect(issuesOf(dues(s, "x", "m1", 100, "2027-01"))).toEqual(["loan_period_outside_schedule"]);
    // Money for the loan's purpose must say which loan.
    expect(issuesOf(dues(s, "x", "m1", 100, "2026-01", { loanId: undefined }))).toEqual(["loan_required"]);
    // The loan must be supplied and match.
    expect(issuesOf(buildContribution(ctx(), s.fund, { purposeId: "L1-loan", memberId: "m1", amount: 1, date: "2026-01-05", accountId: "hdfc", loanId: "L1" }))).toEqual(["loan_unknown"]);
    expect(issuesOf(dues(s, "x", "m1", 100, "2026-01", { loanId: "L9" }))).toEqual(["loan_unknown"]);
  });

  it("keeps savings separate: loan dues can't go to savings, and savings never touch the loan", () => {
    const s = withLoan();
    expect(issuesOf(dues(s, "x", "m1", 100, "2026-01", { purposeId: "L1-sav" }))).toEqual(["loan_purpose_mismatch"]);
    const saving = plan(buildContribution(ctx("s1"), s.fund, { purposeId: "L1-sav", memberId: "m1", amount: 100, date: "2026-01-05", accountId: "hdfc" }, s.loans.L1));
    expect(saving.events[0]).not.toHaveProperty("loanId");
    expect(saving.loan).toBeUndefined();
    expect(saving.increments).toMatchObject({ "byPurpose.L1-sav.held": 100 });
    expect(saving.increments).not.toHaveProperty("byPurpose.L1-loan.held");
  });

  it("non-loan contributions are unchanged, with or without a loan passed", () => {
    const s = withLoan();
    const input = { purposeId: "podupu", memberId: "m1", amount: 100, date: "2026-01-05", accountId: "hdfc" };
    const plain = plan(buildContribution(ctx("p1"), s.fund, input));
    expect(plan(buildContribution(ctx("p1"), s.fund, input, s.loans.L1))).toEqual(plain);
    expect(plain.events[0]).not.toHaveProperty("loanId");
  });

  it("past loan dues can't be backfilled yet (they'd skip the allocation check)", () => {
    const s = withLoan();
    expect(
      issuesOf(buildBackfillContribution(ctx(), s.fund, { purposeId: "L1-loan", memberId: "m1", period: "2026-01", amount: 100, alreadyInBalance: true }))
    ).toEqual(["loan_required"]);
  });
});

describe("buildLoanRepayment", () => {
  const funded = () => collectMonth(withLoan(), "2026-01");

  it("records a full installment as a payout with its split and moves the loan totals", () => {
    const s = funded();
    const row = s.loans.L1.schedule[0];
    const p = plan(repay(s, "r1", row.payment, row.principal, row.interest));
    expect(p.events).toHaveLength(1);
    expect(p.events[0]).toMatchObject({
      id: "r1",
      kind: "payout",
      purposeId: "L1-loan",
      amount: row.payment,
      loanId: "L1",
      principalPart: row.principal,
      interestPart: row.interest,
      recipient: "SBI",
      accountEntryIds: ["gf_r1"],
    });
    expect(p.accountEntries).toEqual([expect.objectContaining({ id: "gf_r1", direction: "debit", source: "group_fund_payout", amount: row.payment })]);
    expect(p.balanceLegs).toEqual([{ accountId: "hdfc", amountDelta: -row.payment, date: "2026-01-25" }]);
    expect(p.increments).toMatchObject({ "totals.held": -row.payment, "totals.payouts": row.payment });
    expect(p.loan).toEqual({
      loanId: "L1",
      mode: "update",
      fields: { lastEventId: "r1" },
      increments: { "totals.principalRepaid": row.principal, "totals.outstanding": -row.principal, "totals.interestPaid": row.interest },
      version: { kind: "increment" },
    });
    const ops = groupFundWritePlanToOps(UID, p, sentinels);
    expect(dataOf(ops.find((o) => o.ref.path === "users/u1/groupFundLoans/L1"))).toEqual({
      lastEventId: "r1",
      updatedAt: TS,
      "totals.principalRepaid": { __inc: row.principal },
      "totals.outstanding": { __inc: -row.principal },
      "totals.interestPaid": { __inc: row.interest },
      version: { __inc: 1 },
    });
    const after = apply(s, p);
    expect(after.loans.L1.totals).toEqual({ principalRepaid: row.principal, interestPaid: row.interest, outstanding: row.closing });
  });

  it("partial, interest-only, off-schedule and several-in-a-month repayments are all actual history", () => {
    let s = funded();
    s = step(s, repay(s, "r1", 4000, 2800, 1200));
    s = step(s, repay(s, "r2", 500, 0, 500, { date: "2026-01-28" }));
    s = step(s, repay(s, "r3", 3000, 3000, 0, { date: "2026-03-17", period: "2026-02" }));
    expect(s.loans.L1.totals).toEqual({ principalRepaid: 5800, interestPaid: 1700, outstanding: 114_200 });
    const interestOnly = s.events.find((e) => e.id === "r2")!;
    expect(interestOnly).toMatchObject({ principalPart: 0, interestPart: 500 });
    expect(s.events.find((e) => e.id === "r3")!.period).toBe("2026-02");
    expect(reconcileGroupLoan(s.loans.L1, s.events)).toEqual([]);
    expect(reconcileGroupFund(s.fund, s.events)).toEqual([]);
  });

  it("interest-only writes no principal increments", () => {
    const p = plan(repay(funded(), "r", 500, 0, 500));
    expect(p.loan!.increments).toEqual({ "totals.interestPaid": 500 });
  });

  it("refuses a split that doesn't add up, too much principal, or more than the purpose holds", () => {
    const s = funded();
    expect(issuesOf(repay(s, "x", 5000, 4000, 999.99))).toEqual(["split_mismatch"]);
    expect(issuesOf(repay(s, "x", 5000, -1, 5001))).toEqual(["split_invalid"]);
    const nearlyPaid = { ...s, loans: { L1: { ...s.loans.L1, totals: { principalRepaid: 119_000, interestPaid: 0, outstanding: 1000 } } } };
    expect(issuesOf(repay(nearlyPaid, "x", 1500, 1000.01, 499.99))).toEqual(["exceeds_outstanding"]);
    expect(issuesOf(repay(s, "x", 20_000, 20_000, 0))).toEqual(["exceeds_held"]);
    expect(issuesOf(repay(s, "x", 100, 100, 0, { accountId: "" }))).toEqual(["account_required"]);
  });

  it("is deterministic per event id, so a retry is the same write (a replay is refused as create-only)", () => {
    const s = funded();
    expect(plan(repay(s, "r1", 4000, 2800, 1200))).toEqual(plan(repay(s, "r1", 4000, 2800, 1200)));
    const a = plan(repay(s, "r1", 4000, 2800, 1200));
    const b = plan(repay(s, "r2", 4000, 2800, 1200));
    expect(a.events[0].id).not.toBe(b.events[0].id);
    expect(a.accountEntries[0].id).toBe("gf_r1");
  });

  it("the loan's purpose can't be paid out any other way", () => {
    const s = funded();
    expect(issuesOf(buildPayout(ctx(), s.fund, { purposeId: "L1-loan", amount: 100, date: "2026-01-25", accountId: "hdfc" }))).toEqual([
      "loan_repayment_required",
    ]);
    expect(issuesOf(buildPastPayout(ctx(), s.fund, { purposeId: "L1-loan", amount: 100, date: "2026-01-25" }))).toEqual([
      "loan_repayment_required",
    ]);
  });

  it("refuses an unknown, mismatched or closed loan", () => {
    const s = funded();
    expect(issuesOf(buildLoanRepayment(ctx(), s.fund, null, { amount: 1, principalPart: 1, interestPart: 0, date: "2026-01-25", accountId: "hdfc" }))).toEqual([
      "loan_unknown",
    ]);
    const other = { ...s, loans: { L1: { ...s.loans.L1, fundId: "f2" } } };
    expect(issuesOf(repay(other, "x", 1, 1, 0))).toEqual(["loan_unknown"]);
    const closed = { ...s, loans: { L1: { ...s.loans.L1, status: "closed" as const } } };
    expect(issuesOf(repay(closed, "x", 1, 1, 0))).toEqual(["loan_closed"]);
  });
});

describe("buildLoanAllocationChange", () => {
  const change = (s: State, over: Partial<Parameters<typeof buildLoanAllocationChange>[3]> = {}) =>
    buildLoanAllocationChange(ctx("alloc"), s.fund, s.loans.L1, {
      effectivePeriod: "2026-05",
      memberIds: ["m1", "m2"],
      approved: true,
      ...over,
    });

  it("appends an approved future change and writes only the loan", () => {
    const s = withLoan();
    const p = plan(change(s, { note: "Anu left" }));
    expect(p.mode).toBe("none");
    expect(p.loan!.version).toEqual({ kind: "expect", next: 2 });
    const ops = groupFundWritePlanToOps(UID, p, sentinels);
    expect(ops.map((o) => [o.op, o.ref.path])).toEqual([["update", "users/u1/groupFundLoans/L1"]]);
    const allocations = p.loan!.fields.allocations as GroupLoan["allocations"];
    expect(allocations).toHaveLength(2);
    expect(allocations[0]).toEqual(s.loans.L1.allocations[0]);
    expect(allocations[1]).toEqual({ effectivePeriod: "2026-05", memberIds: ["m1", "m2"], approvedAtMs: NOW, approvedBy: UID, note: "Anu left" });
  });

  it("keeps earlier months' dues, the schedule and the principal exactly as they were", () => {
    const s = withLoan();
    const months = ["2026-01", "2026-02", "2026-03", "2026-04"];
    const before = months.map((m) => memberDuesFor(s.loans.L1, m));
    const after = step(s, change(s));
    expect(months.map((m) => memberDuesFor(after.loans.L1, m))).toEqual(before);
    expect(after.loans.L1.schedule).toEqual(s.loans.L1.schedule);
    expect(after.loans.L1.interestBearingPrincipal).toBe(s.loans.L1.interestBearingPrincipal);
    expect(after.loans.L1.sanctionedPrincipal).toBe(s.loans.L1.sanctionedPrincipal);
    expect(Object.keys(memberDuesFor(after.loans.L1, "2026-05")!.dues)).toEqual(["m1", "m2"]);
    // From May, m3 no longer owes loan dues; April still does.
    expect(issuesOf(dues(after, "x", "m3", 100, "2026-05"))).toEqual(["member_not_in_allocation"]);
    expect(issuesOf(dues(after, "x", "m3", 100, "2026-04"))).toEqual([]);
  });

  it("refuses missing approval, retroactive months, closed loans and non-members", () => {
    const s = withLoan();
    expect(issuesOf(change(s, { approved: false }))).toEqual(["approval_required"]);
    expect(issuesOf(change(s, { effectivePeriod: "2026-03" }))).toEqual(["allocation_retroactive"]);
    expect(issuesOf(change(s, { memberIds: ["m1", "zz"] }))).toEqual(["member_unknown"]);
    expect(issuesOf(change(s, { memberIds: ["m1", "gone"] }))).toEqual(["member_archived"]);
    expect(issuesOf(change(s, { effectivePeriod: "2026-05", memberIds: ["m1", "later"] }))).toEqual(["member_not_owing"]);
    expect(issuesOf(change(s, { memberIds: ["m1", "m2", "m3"], savingsPerMember: 100 }))).toEqual(["allocation_unchanged"]);
    // Leaving savings out is a real change: it stops savings from that month.
    expect(issuesOf(change(s, { memberIds: ["m1", "m2", "m3"] }))).toEqual([]);
    const closed = { ...s, loans: { L1: { ...s.loans.L1, status: "closed" as const } } };
    expect(issuesOf(change(closed))).toEqual(["loan_closed"]);
    const noSavings = withLoan({ savingsPerMember: undefined });
    expect(issuesOf(change(noSavings, { savingsPerMember: 50 }))).toEqual(["savings_invalid"]);
  });
});

describe("buildCloseGroupLoan and a later loan", () => {
  /** A loan repaid in one go from money already held (an opening balance). */
  function repaidInFull(): State {
    let s = withLoan();
    s = step(s, buildOpening(ctx("open"), s.fund, { purposeId: "L1-loan", amount: 130_000, date: "2026-01-01", accountId: "hdfc" }));
    return step(s, repay(s, "rAll", 126_000, 120_000, 6000));
  }

  it("closes a fully repaid loan, archives its purpose and clears activeLoanId", () => {
    const s = repaidInFull();
    const p = plan(buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
    expect(p.fields.activeLoanId).toBeNull();
    const after = p.fields.purposes as { id: string; archived?: boolean }[];
    expect(after.find((x) => x.id === "L1-loan")).toEqual({
      id: "L1-loan",
      name: "SBI loan",
      cadence: "monthly",
      archived: true,
      loanId: "L1",
      loanRole: "repayment",
    });
    // Proceeds are archived too; savings stay open for the members.
    expect(after.find((x) => x.id === "L1-prc")!.archived).toBe(true);
    expect(after.find((x) => x.id === "L1-sav")!.archived).toBeUndefined();
    expect(p.version).toEqual({ kind: "expect", next: s.fund.version! + 1 });
    expect(p.loan).toEqual({
      loanId: "L1",
      mode: "update",
      fields: { status: "closed", closedAtMs: NOW },
      increments: {},
      version: { kind: "expect", next: s.loans.L1.version! + 1 },
    });
    expect(p.events).toEqual([]);
  });

  it("refuses to close with principal outstanding (no write-off in release 1)", () => {
    const s = collectMonth(withLoan(), "2026-01");
    expect(issuesOf(buildCloseGroupLoan(ctx(), s.fund, s.loans.L1))).toEqual(["loan_outstanding"]);
  });

  it("after closing: history stays, no new dues or repayments, and a new loan can start", () => {
    let s = repaidInFull();
    s = step(s, buildCloseGroupLoan(ctx("close"), s.fund, s.loans.L1));
    expect(s.loans.L1).toMatchObject({ status: "closed", totals: { principalRepaid: 120_000, interestPaid: 6000, outstanding: 0 } });
    expect(issuesOf(dues(s, "x", "m1", 100))).not.toEqual([]);
    expect(issuesOf(repay(s, "x", 100, 100, 0))).toEqual(["loan_closed"]);
    expect(issuesOf(buildCloseGroupLoan(ctx(), s.fund, s.loans.L1))).toEqual(["loan_closed"]);
    // A closed loan's repayment can't be undone (it would reopen a closed loan).
    const rAll = s.events.find((e) => e.id === "rAll")!;
    expect(issuesOf(buildReversal(ctx(), s.fund, { target: rAll, knownEvents: s.events, date: "2026-05-01", loan: s.loans.L1 }))).toEqual([
      "loan_closed",
    ]);
    const next = plan(buildCreateGroupLoan(ctx("create2"), s.fund, loanInput({ loanId: "L2", name: "Canara loan", firstPeriod: "2026-06" })));
    expect(next.fields.activeLoanId).toBe("L2");
    const ids = (next.fields.purposes as { id: string; archived?: boolean }[]).map((p) => [p.id, Boolean(p.archived)]);
    expect(ids).toContainEqual(["L1-loan", true]);
    expect(ids).toContainEqual(["L2-loan", false]);
  });

  it("an edit can't archive, re-link or put an expected amount on the active loan's purpose", () => {
    const s = withLoan();
    const edit = (purposes: GroupFund["purposes"]) => buildEditGroupFund(ctx(), s.fund, { purposes });
    const loanPurpose = s.fund.purposes.find((p) => p.id === "L1-loan")!;
    const others = s.fund.purposes.filter((p) => p.id !== "L1-loan");
    expect(issuesOf(edit([...others, { ...loanPurpose, archived: true }]))).toEqual(["loan_purpose_locked"]);
    expect(issuesOf(edit([...others, { ...loanPurpose, expectedPerMember: 500 }]))).toEqual(["loan_purpose_locked"]);
    // A form that drops `loanId` (or sends a different one) keeps the stored link.
    const renamed = plan(edit([...others, { id: "L1-loan", name: "SBI term loan", cadence: "monthly", loanId: "HACK" }]));
    expect((renamed.fields.purposes as { id: string; loanId?: string }[]).find((p) => p.id === "L1-loan")!.loanId).toBe("L1");
    // A new purpose can't claim a loan.
    const added = plan(edit([...s.fund.purposes, { id: "np", name: "New", cadence: "adhoc", loanId: "L1" }]));
    expect((added.fields.purposes as { id: string; loanId?: string }[]).find((p) => p.id === "np")).not.toHaveProperty("loanId");
  });
});

describe("loan reversals", () => {
  function repaid(): State {
    let s = collectMonth(withLoan(), "2026-01");
    s = step(s, repay(s, "r1", 4000, 2800, 1200));
    return step(s, repay(s, "r2", 3000, 2500, 500));
  }
  const undo = (s: State, eventId: string, over: Partial<Parameters<typeof buildReversal>[2]> = {}) =>
    buildReversal(ctx("undo"), s.fund, { target: s.events.find((e) => e.id === eventId)!, knownEvents: s.events, date: "2026-02-02", loan: s.loans.L1, ...over });

  it("undoes a repayment exactly: split copied, loan totals and account moved back", () => {
    const s = repaid();
    const p = plan(undo(s, "r2"));
    expect(p.events[0]).toMatchObject({ id: "rev_r2", kind: "reversal", reversedKind: "payout", loanId: "L1", principalPart: 2500, interestPart: 500, amount: 3000 });
    expect(p.accountEntries).toEqual([expect.objectContaining({ id: "gf_rev_r2", direction: "credit", amount: 3000, reversalOf: "gf_r2" })]);
    expect(p.loan).toEqual({
      loanId: "L1",
      mode: "update",
      fields: { lastEventId: "rev_r2" },
      increments: { "totals.principalRepaid": -2500, "totals.outstanding": 2500, "totals.interestPaid": -500 },
      version: { kind: "increment" },
    });
    const after = apply(s, p);
    expect(after.loans.L1.totals).toEqual({ principalRepaid: 2800, interestPaid: 1200, outstanding: 117_200 });
    expect(rebuildGroupLoanTotals(after.events, after.loans.L1).totals).toEqual(after.loans.L1.totals);
    expect(reconcileGroupLoan(after.loans.L1, after.events)).toEqual([]);
    expect(reconcileGroupFund(after.fund, after.events)).toEqual([]);
  });

  it("refuses a second undo of the same repayment", () => {
    const s = step(repaid(), undo(repaid(), "r2"));
    expect(issuesOf(undo(s, "r2"))).toEqual(["already_reversed"]);
  });

  it("refuses inconsistent data: no loan, the wrong loan, or a split that doesn't add up", () => {
    const s = repaid();
    expect(issuesOf(undo(s, "r2", { loan: null }))).toEqual(["loan_unknown"]);
    expect(issuesOf(undo(s, "r2", { loan: { ...s.loans.L1, id: "L9" } }))).toEqual(["loan_unknown"]);
    const tampered = { ...s.events.find((e) => e.id === "r2")!, principalPart: 2000 };
    expect(issuesOf(undo(s, "r2", { target: tampered }))).toEqual(["reversal_not_allowed"]);
    // Stored totals that couldn't have included this repayment.
    const drifted = { ...s.loans.L1, totals: { principalRepaid: 100, interestPaid: 1700, outstanding: 119_900 } };
    expect(issuesOf(undo(s, "r2", { loan: drifted }))).toEqual(["reversal_not_allowed"]);
  });

  it("undoing loan dues copies the loan link and leaves the loan's totals alone", () => {
    const s = repaid();
    const contribution = s.events.find((e) => e.kind === "contribution")!;
    const p = plan(undo(s, contribution.id, { loan: undefined }));
    expect(p.events[0]).toMatchObject({ kind: "reversal", reversedKind: "contribution", loanId: "L1" });
    expect(p.events[0]).not.toHaveProperty("principalPart");
    expect(p.loan).toBeUndefined();
  });

  it("non-loan reversals are unchanged", () => {
    let s = withLoan();
    s = step(s, buildContribution(ctx("pc"), s.fund, { purposeId: "podupu", memberId: "m1", amount: 100, date: "2026-01-05", accountId: "hdfc" }));
    const target = s.events[0];
    const without = plan(buildReversal(ctx("u"), s.fund, { target, knownEvents: s.events, date: "2026-01-06" }));
    const withLoanArg = plan(buildReversal(ctx("u"), s.fund, { target, knownEvents: s.events, date: "2026-01-06", loan: s.loans.L1 }));
    expect(withLoanArg).toEqual(without);
    expect(without.events[0]).not.toHaveProperty("loanId");
    expect(without.loan).toBeUndefined();
  });
});

describe("end to end: stored totals equal the history", () => {
  it("dues, partial and interest-only repayments, an undo and an allocation change reconcile exactly", () => {
    let s = withLoan();
    s = collectMonth(s, "2026-01");
    s = collectMonth(s, "2026-02");
    s = step(s, dues(s, "partial", "m2", 1000, "2026-03"));
    const jan = s.loans.L1.schedule[0];
    s = step(s, repay(s, "r1", jan.payment, jan.principal, jan.interest));
    s = step(s, repay(s, "r2", 700, 0, 700, { date: "2026-02-26" }));
    s = step(s, repay(s, "r3", 5000, 4300, 700, { date: "2026-02-27" }));
    s = step(s, buildReversal(ctx("undo3"), s.fund, { target: s.events.find((e) => e.id === "r3")!, knownEvents: s.events, date: "2026-03-01", loan: s.loans.L1 }));
    s = step(s, buildLoanAllocationChange(ctx("alloc"), s.fund, s.loans.L1, { effectivePeriod: "2026-05", memberIds: ["m1", "m2"], approved: true }));

    expect(rebuildGroupLoanTotals(s.events, s.loans.L1)).toEqual({ totals: s.loans.L1.totals, invalidEventIds: [] });
    expect(reconcileGroupLoan(s.loans.L1, s.events)).toEqual([]);
    expect(reconcileGroupFund(s.fund, s.events)).toEqual([]);
    expect(s.loans.L1.totals).toEqual({
      principalRepaid: jan.principal,
      interestPaid: Math.round((jan.interest + 700) * 100) / 100,
      outstanding: Math.round((120_000 - jan.principal) * 100) / 100,
    });
    // The bank schedule never moved.
    const p = projectGroupLoanSchedule({ principal: 120_000, annualRatePct: 12, tenureMonths: 12, firstPeriod: "2026-01" });
    expect(p.ok && s.loans.L1.schedule).toEqual(p.ok && p.projection.rows);
  });
});
