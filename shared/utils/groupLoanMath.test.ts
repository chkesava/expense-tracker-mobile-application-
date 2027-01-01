import { describe, expect, it } from "vitest";

import type { GroupFundEvent } from "../types/groupFund";
import type { GroupLoan, GroupLoanAllocation, GroupLoanEventLike } from "../types/groupFundLoan";
import { GROUP_LOAN_CALC_VERSION } from "../types/groupFundLoan";
import {
  allocateEqually,
  allocationFor,
  appendGroupLoanAllocation,
  applyGroupLoanRepayment,
  compareScheduleToActual,
  emptyGroupLoanTotals,
  groupLoanMemberDues,
  groupLoanPrincipal,
  initialGroupLoanAllocation,
  memberDuesFor,
  projectGroupLoan,
  projectGroupLoanSchedule,
  rebuildGroupLoanTotals,
  reconcileGroupLoan,
  solveGroupLoanTenure,
  splitFromInterest,
  validateGroupLoanRepayment,
} from "./groupLoanMath";

const paise = (v: number) => Math.round(v * 100);
const sumPaise = (values: number[]) => values.reduce((s, v) => s + paise(v), 0);

function schedule(principal: number, annualRatePct: number, tenureMonths: number, firstPeriod = "2026-01") {
  const r = projectGroupLoanSchedule({ principal, annualRatePct, tenureMonths, firstPeriod });
  if (!r.ok) throw new Error(r.issues.join(","));
  return r.projection;
}

const approval = { approvedAtMs: 1_700_000_000_000, approvedBy: "admin-uid" };

function loanWith(overrides: Partial<GroupLoan> = {}): GroupLoan {
  const projection = schedule(120_000, 12, 12, "2026-01");
  return {
    id: "L1",
    fundId: "F1",
    name: "Bank loan",
    purposeId: "loan",
    status: "active",
    mode: "total",
    sanctionedPrincipal: 120_000,
    interestBearingPrincipal: 120_000,
    annualRatePct: 12,
    tenureMonths: 12,
    firstPeriod: "2026-01",
    method: "reducing_monthly",
    calcVersion: projection.calcVersion,
    installment: projection.installment,
    schedule: projection.rows,
    allocations: [{ effectivePeriod: "2026-01", memberIds: ["a", "b", "c"], ...approval }],
    totals: emptyGroupLoanTotals(120_000),
    ...overrides,
  };
}

let seq = 0;
function repayment(
  amount: number,
  principalPart: number,
  interestPart: number,
  date: string,
  extra: Partial<GroupLoanEventLike> = {}
): GroupLoanEventLike {
  seq += 1;
  return { id: `p${seq}`, kind: "payout", amount, date, loanId: "L1", principalPart, interestPart, ...extra };
}

function reversalOf(target: GroupLoanEventLike, date = "2026-03-01"): GroupLoanEventLike {
  return {
    id: `rev_${target.id}`,
    kind: "reversal",
    reversalOf: target.id,
    reversedKind: "payout",
    amount: target.amount,
    date,
    loanId: target.loanId,
    principalPart: target.principalPart,
    interestPart: target.interestPart,
  };
}

// ---------------------------------------------------------------------------

describe("groupLoanPrincipal", () => {
  it("per member: principal × participants, exact to the paisa", () => {
    expect(groupLoanPrincipal({ mode: "per_member", principalPerMember: 25_000, participantCount: 10 })).toEqual({
      ok: true,
      sanctionedPrincipal: 250_000,
    });
    expect(groupLoanPrincipal({ mode: "per_member", principalPerMember: 1234.56, participantCount: 3 })).toEqual({
      ok: true,
      sanctionedPrincipal: 3703.68,
    });
  });

  it("total group: the entered principal", () => {
    expect(groupLoanPrincipal({ mode: "total", groupPrincipal: 500_000, participantCount: 7 })).toEqual({
      ok: true,
      sanctionedPrincipal: 500_000,
    });
  });

  it("refuses bad modes, principals and participant counts", () => {
    const bad = (input: Parameters<typeof groupLoanPrincipal>[0]) => {
      const r = groupLoanPrincipal(input);
      return r.ok ? [] : r.issues;
    };
    expect(bad({ mode: "weekly" as never, groupPrincipal: 10, participantCount: 1 })).toEqual(["mode_invalid"]);
    expect(bad({ mode: "total", groupPrincipal: 0, participantCount: 1 })).toEqual(["principal_not_positive"]);
    expect(bad({ mode: "total", groupPrincipal: -5, participantCount: 1 })).toEqual(["principal_not_positive"]);
    expect(bad({ mode: "total", groupPrincipal: 1.234, participantCount: 1 })).toEqual(["principal_too_precise"]);
    expect(bad({ mode: "total", groupPrincipal: 1e9, participantCount: 1 })).toEqual(["principal_too_large"]);
    expect(bad({ mode: "total", groupPrincipal: Number.NaN, participantCount: 1 })).toEqual(["principal_invalid"]);
    expect(bad({ mode: "per_member", participantCount: 2 })).toEqual(["principal_invalid"]);
    expect(bad({ mode: "per_member", principalPerMember: 10, participantCount: 0 })).toEqual(["participants_invalid"]);
    expect(bad({ mode: "per_member", principalPerMember: 10, participantCount: 201 })).toEqual(["participants_invalid"]);
    expect(bad({ mode: "per_member", principalPerMember: 10, participantCount: 2.5 })).toEqual(["participants_invalid"]);
    // Per-member × participants may not exceed the amount bound.
    expect(bad({ mode: "per_member", principalPerMember: 10_000_000, participantCount: 200 })).toEqual([
      "principal_too_large",
    ]);
  });
});

describe("projectGroupLoanSchedule", () => {
  it("zero interest: P / n, the last row absorbing the paisa remainder", () => {
    const p = schedule(1000, 0, 3);
    expect(p.installment).toBe(333.33);
    expect(p.rows.map((r) => r.payment)).toEqual([333.33, 333.33, 333.34]);
    expect(p.rows.every((r) => r.interest === 0)).toBe(true);
    expect(p.totalInterest).toBe(0);
    expect(p.totalPayment).toBe(1000);
  });

  it("reducing balance: EMI formula, interest on the opening balance", () => {
    const p = schedule(100_000, 12, 12);
    expect(p.monthlyRate).toBeCloseTo(0.01, 12);
    expect(p.installment).toBe(8884.88);
    expect(p.rows[0]).toEqual({
      installment: 1,
      period: "2026-01",
      opening: 100_000,
      interest: 1000,
      principal: 7884.88,
      payment: 8884.88,
      closing: 92_115.12,
    });
    // Row 2 interest comes from row 2's opening (the reduced balance).
    expect(p.rows[1].opening).toBe(92_115.12);
    expect(p.rows[1].interest).toBe(921.15);
    expect(p.calcVersion).toBe(GROUP_LOAN_CALC_VERSION);
  });

  it("uses the explicitly chosen first installment month, across a year end", () => {
    const p = schedule(3000, 10, 4, "2026-11");
    expect(p.rows.map((r) => r.period)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(p.rows.map((r) => r.installment)).toEqual([1, 2, 3, 4]);
  });

  it("final outstanding is zero and principal repaid equals the original principal", () => {
    for (const [principal, rate, n] of [
      [100_000, 12, 12],
      [250_000, 14.5, 36],
      [1_000_000, 9.75, 120],
      [3703.68, 18, 7],
      [999_999_999, 24, 120],
      [120, 36, 120],
      [5000, 0, 120],
    ] as const) {
      const p = schedule(principal, rate, n);
      expect(p.rows).toHaveLength(n);
      expect(p.rows[n - 1].closing).toBe(0);
      expect(sumPaise(p.rows.map((r) => r.principal))).toBe(paise(principal));
      expect(sumPaise(p.rows.map((r) => r.payment))).toBe(paise(p.totalPayment));
      expect(paise(p.totalPayment)).toBe(paise(principal) + paise(p.totalInterest));
      for (const [i, r] of p.rows.entries()) {
        expect(paise(r.payment)).toBe(paise(r.interest) + paise(r.principal));
        expect(paise(r.closing)).toBe(paise(r.opening) - paise(r.principal));
        expect(r.interest).toBeGreaterThanOrEqual(0);
        expect(r.principal).toBeGreaterThanOrEqual(0);
        if (i > 0) expect(r.opening).toBe(p.rows[i - 1].closing);
      }
    }
  });

  it("only the final installment differs from the EMI, by a rounding residue", () => {
    for (const [principal, rate, n] of [
      [100_000, 12, 12],
      [250_000, 14.5, 36],
      [1_000_000, 9.75, 120],
      [500_000, 18, 60],
    ] as const) {
      const p = schedule(principal, rate, n);
      for (const r of p.rows.slice(0, -1)) expect(r.payment).toBe(p.installment);
      expect(Math.abs(p.rows[n - 1].payment - p.installment)).toBeLessThan(1);
    }
    // At the rate and tenure caps the compounded EMI rounding stays a few rupees
    // (bound ≈ 0.005·((1+r)^n − 1)/r ≈ ₹5.6 at 36 % over 120 months).
    for (const principal of [120, 100_000, 1_000_000, 999_999_999]) {
      const p = schedule(principal, 36, 120);
      expect(Math.abs(p.rows[119].payment - p.installment)).toBeLessThan(5.7);
    }
    // A residue that is actually visible: 1000 / 3.
    expect(schedule(1000, 0, 3).rows[2].payment - schedule(1000, 0, 3).installment).toBeCloseTo(0.01, 10);
  });

  it("is deterministic (a frozen schedule rebuilds identically)", () => {
    expect(schedule(250_000, 14.5, 36)).toEqual(schedule(250_000, 14.5, 36));
  });

  it("refuses invalid terms and financial boundaries", () => {
    const issues = (principal: number, annualRatePct: number, tenureMonths: number, firstPeriod = "2026-01") => {
      const r = projectGroupLoanSchedule({ principal, annualRatePct, tenureMonths, firstPeriod });
      return r.ok ? [] : r.issues;
    };
    expect(issues(1000, 12, 0)).toEqual(["tenure_invalid"]);
    expect(issues(1000, 12, 121)).toEqual(["tenure_invalid"]);
    expect(issues(1000, 12, 6.5)).toEqual(["tenure_invalid"]);
    expect(issues(1000, 12, 120)).toEqual([]);
    expect(issues(1000, -1, 12)).toEqual(["rate_invalid"]);
    expect(issues(1000, 36.0001, 12)).toEqual(["rate_invalid"]);
    expect(issues(1000, 100, 12)).toEqual(["rate_invalid"]);
    expect(issues(1000, 12.34567, 12)).toEqual(["rate_invalid"]);
    expect(issues(1000, 12.3456, 12)).toEqual([]);
    expect(issues(1000, 36, 12)).toEqual([]);
    expect(issues(1000, Number.POSITIVE_INFINITY, 12)).toEqual(["rate_invalid"]);
    expect(issues(1000, 12, 12, "2026-13")).toEqual(["period_invalid"]);
    expect(issues(1000, 12, 12, "2026-1")).toEqual(["period_invalid"]);
    expect(issues(0, 12, 12)).toEqual(["principal_not_positive"]);
    expect(issues(100.005, 12, 12)).toEqual(["principal_too_precise"]);
    // Less than ₹1 of principal per installment would pay off early.
    expect(issues(119.99, 12, 120)).toEqual(["principal_too_small"]);
  });
});

describe("solveGroupLoanTenure", () => {
  it("round-trips the exact EMI already proven for 100,000 @ 12% / 12 months", () => {
    // schedule(100_000, 12, 12).installment === 8884.88 (asserted above).
    const r = solveGroupLoanTenure({ principal: 100_000, annualRatePct: 12, installment: 8884.88 });
    expect(r).toEqual({ ok: true, tenureMonths: 12 });
  });

  it("zero interest: a literally fixed ₹333.33/month on ₹1,000 needs a small 4th payment", () => {
    // 3 × ₹333.33 = ₹999.99 — one paisa short of ₹1,000 (the true EMI is
    // 333.333…, rounded down). A naive `principal / installment` estimate
    // reads ≈3.00003 and could be mis-rounded either way; the month-by-month
    // simulation gets the honest answer: a truly fixed ₹333.33 payment really
    // does leave one paisa outstanding after 3 months, needing a 4th, tiny
    // payment to clear it — correct, not a rounding bug.
    const r = solveGroupLoanTenure({ principal: 1000, annualRatePct: 0, installment: 333.33 });
    expect(r).toEqual({ ok: true, tenureMonths: 4 });
    // Paying one paisa more a month clears it in exactly 3, confirming the
    // function responds the way it should to the rounding, not by accident.
    expect(solveGroupLoanTenure({ principal: 1000, annualRatePct: 0, installment: 333.34 })).toEqual({ ok: true, tenureMonths: 3 });
  });

  it("a larger fixed installment pays the same loan off sooner", () => {
    const r = solveGroupLoanTenure({ principal: 100_000, annualRatePct: 12, installment: 15_000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tenureMonths).toBeLessThan(12);
    // Confirm it actually clears: feeding the solved tenure back through the
    // real schedule builder must reach a zero closing balance.
    const p = schedule(100_000, 12, r.tenureMonths);
    expect(p.rows[r.tenureMonths - 1].closing).toBe(0);
  });

  it("refuses an installment that doesn't even cover a month's interest", () => {
    // 1% monthly on 100,000 is ₹1,000 interest alone.
    expect(solveGroupLoanTenure({ principal: 100_000, annualRatePct: 12, installment: 1000 })).toEqual({
      ok: false,
      issues: ["installment_too_small"],
    });
    expect(solveGroupLoanTenure({ principal: 100_000, annualRatePct: 12, installment: 500 })).toEqual({
      ok: false,
      issues: ["installment_too_small"],
    });
  });

  it("refuses an installment so small it would take longer than the 120-month cap", () => {
    const r = solveGroupLoanTenure({ principal: 1_000_000, annualRatePct: 12, installment: 10_001 });
    expect(r).toEqual({ ok: false, issues: ["installment_too_small"] });
  });

  it("validates principal/rate/installment the same way the rest of this module does", () => {
    expect(solveGroupLoanTenure({ principal: 0, annualRatePct: 12, installment: 1000 })).toEqual({
      ok: false,
      issues: ["principal_not_positive"],
    });
    expect(solveGroupLoanTenure({ principal: 1000, annualRatePct: -1, installment: 1000 })).toEqual({
      ok: false,
      issues: ["rate_invalid"],
    });
    expect(solveGroupLoanTenure({ principal: 1000, annualRatePct: 12, installment: 0 })).toEqual({
      ok: false,
      issues: ["amount_not_positive"],
    });
  });
});

describe("projectGroupLoan", () => {
  it("per member mode: schedule on the group total", () => {
    const r = projectGroupLoan({
      mode: "per_member",
      principalPerMember: 10_000,
      participantCount: 12,
      interestBearingPrincipal: 120_000,
      annualRatePct: 12,
      tenureMonths: 12,
      firstPeriod: "2026-04",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sanctionedPrincipal).toBe(120_000);
    expect(r.interestBearingPrincipal).toBe(120_000);
    expect(r.projection).toEqual(schedule(120_000, 12, 12, "2026-04"));
  });

  it("Phase 2.2: the schedule runs on the explicitly chosen interest-bearing principal, not the sanctioned one", () => {
    // Bank sanctions ₹1,20,000; ₹1,00,000 actually arrives; the organiser picks ₹1,00,000.
    const r = projectGroupLoan({
      mode: "total",
      groupPrincipal: 120_000,
      interestBearingPrincipal: 100_000,
      participantCount: 4,
      annualRatePct: 12,
      tenureMonths: 12,
      firstPeriod: "2026-01",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sanctionedPrincipal).toBe(120_000);
    expect(r.interestBearingPrincipal).toBe(100_000);
    expect(r.projection).toEqual(schedule(100_000, 12, 12));
    expect(r.projection.installment).toBe(8884.88);
    expect(r.projection.rows[0].opening).toBe(100_000);
  });

  it("Phase 2.2: refuses an interest-bearing principal that is missing, not positive or above the sanctioned amount", () => {
    const issues = (interestBearingPrincipal: number) => {
      const r = projectGroupLoan({
        mode: "per_member",
        principalPerMember: 30_000,
        participantCount: 4,
        interestBearingPrincipal,
        annualRatePct: 12,
        tenureMonths: 12,
        firstPeriod: "2026-01",
      });
      return r.ok ? [] : r.issues;
    };
    expect(issues(120_000)).toEqual([]); // equal to the sanctioned amount is fine
    expect(issues(120_000.01)).toEqual(["interest_bearing_exceeds_sanctioned"]);
    expect(issues(0)).toEqual(["interest_bearing_invalid"]);
    expect(issues(-1)).toEqual(["interest_bearing_invalid"]);
    expect(issues(1.005)).toEqual(["interest_bearing_invalid"]);
    expect(issues(undefined as unknown as number)).toEqual(["interest_bearing_invalid"]);
    // Small enough to pay off early is still refused by the schedule checks.
    expect(issues(11.99)).toEqual(["principal_too_small"]);
  });

  it("reports every problem at once", () => {
    const r = projectGroupLoan({
      mode: "total",
      groupPrincipal: -1,
      interestBearingPrincipal: 1,
      participantCount: 0,
      annualRatePct: 37,
      tenureMonths: 0,
      firstPeriod: "x",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.sort()).toEqual(
      ["participants_invalid", "period_invalid", "principal_not_positive", "rate_invalid", "tenure_invalid"].sort()
    );
  });
});

describe("allocateEqually", () => {
  it("splits equally when the total divides exactly", () => {
    expect(allocateEqually(9000, ["a", "b", "c"])).toEqual({ ok: true, dues: { a: 3000, b: 3000, c: 3000 } });
  });

  it("gives leftover paise to the first members by sorted id, whatever the input order", () => {
    const expected = { ok: true, dues: { a: 33.34, b: 33.33, c: 33.33 } };
    expect(allocateEqually(100, ["c", "a", "b"])).toEqual(expected);
    expect(allocateEqually(100, ["b", "c", "a"])).toEqual(expected);
    const two = allocateEqually(100.02, ["m2", "m1", "m3"]);
    expect(two).toEqual({ ok: true, dues: { m1: 33.34, m2: 33.34, m3: 33.34 } });
    const r = allocateEqually(8884.88, ["z", "y", "x", "w", "v", "u", "t"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(sumPaise(Object.values(r.dues))).toBe(888_488);
    const values = Object.values(r.dues).map(paise);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
    expect(r.dues.t).toBe(1269.27);
    expect(r.dues.z).toBe(1269.26);
  });

  it("dues always add up to the installment exactly", () => {
    const members = Array.from({ length: 13 }, (_, i) => `m${i}`);
    for (const total of [0.01, 0.12, 1, 99.99, 8884.88, 12_345.67, 999_999_998.99]) {
      const r = allocateEqually(total, members);
      expect(r.ok).toBe(true);
      if (r.ok) expect(sumPaise(Object.values(r.dues))).toBe(paise(total));
    }
  });

  it("refuses empty, duplicate or unsafe member lists and bad totals", () => {
    const issues = (total: number, ids: string[]) => {
      const r = allocateEqually(total, ids);
      return r.ok ? [] : r.issues;
    };
    expect(issues(100, [])).toEqual(["members_required"]);
    expect(issues(100, ["a", "a"])).toEqual(["member_duplicate"]);
    expect(issues(100, ["a.b"])).toEqual(["member_invalid"]);
    expect(issues(100, Array.from({ length: 201 }, (_, i) => `m${i}`))).toEqual(["too_many_members"]);
    expect(issues(0, ["a"])).toEqual(["amount_not_positive"]);
    expect(issues(1.001, ["a"])).toEqual(["amount_too_precise"]);
  });
});

describe("effective-dated allocations", () => {
  const first: GroupLoanAllocation = { effectivePeriod: "2026-01", memberIds: ["a", "b", "c"], ...approval };
  const second: GroupLoanAllocation = { effectivePeriod: "2026-06", memberIds: ["a", "b"], ...approval };

  it("allocationFor returns the latest allocation on or before the month", () => {
    const loan = loanWith({ allocations: [first, second] });
    expect(allocationFor(loan, "2025-12")).toBeNull();
    expect(allocationFor(loan, "2026-01")).toBe(first);
    expect(allocationFor(loan, "2026-05")).toBe(first);
    expect(allocationFor(loan, "2026-06")).toBe(second);
    expect(allocationFor(loan, "2027-03")).toBe(second);
    // Stored order does not matter.
    expect(allocationFor(loanWith({ allocations: [second, first] }), "2026-05")).toBe(first);
  });

  it("memberDuesFor splits that month's projected payment across that month's members", () => {
    const loan = loanWith({ allocations: [first, second] });
    const jan = memberDuesFor(loan, "2026-01")!;
    expect(Object.keys(jan.dues)).toEqual(["a", "b", "c"]);
    expect(sumPaise(Object.values(jan.dues))).toBe(paise(loan.schedule[0].payment));
    const jun = memberDuesFor(loan, "2026-06")!;
    expect(Object.keys(jun.dues)).toEqual(["a", "b"]);
    expect(sumPaise(Object.values(jun.dues))).toBe(paise(loan.schedule[5].payment));
    // Last month uses the last row's own payment (with its residue).
    const dec = memberDuesFor(loan, "2026-12")!;
    expect(sumPaise(Object.values(dec.dues))).toBe(paise(loan.schedule[11].payment));
    expect(memberDuesFor(loan, "2027-01")).toBeNull();
    expect(memberDuesFor(loanWith({ allocations: [] }), "2026-01")).toBeNull();
  });

  it("savings are reported separately and never part of the loan dues", () => {
    const loan = loanWith({ allocations: [{ ...first, savingsPerMember: 100 }] });
    const d = memberDuesFor(loan, "2026-02")!;
    expect(d.savingsPerMember).toBe(100);
    expect(sumPaise(Object.values(d.dues))).toBe(paise(loan.schedule[1].payment));
  });

  it("an appended change leaves earlier months and allocations exactly as they were", () => {
    const loan = loanWith({ allocations: [first] });
    const before = (["2026-01", "2026-02", "2026-03"] as const).map((p) => memberDuesFor(loan, p));
    const snapshot = JSON.parse(JSON.stringify(loan.allocations));
    const r = appendGroupLoanAllocation(loan, { ...second, effectivePeriod: "2026-04" }, "2026-04");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(loan.allocations).toEqual(snapshot); // input not mutated
    expect(r.allocations[0]).toEqual(first);
    const after = { ...loan, allocations: r.allocations };
    expect((["2026-01", "2026-02", "2026-03"] as const).map((p) => memberDuesFor(after, p))).toEqual(before);
    expect(Object.keys(memberDuesFor(after, "2026-04")!.dues)).toEqual(["a", "b"]);
    // The bank schedule itself is untouched.
    expect(after.schedule).toBe(loan.schedule);
  });

  it("refuses retroactive, out-of-order, unchanged, out-of-loan and unapproved changes", () => {
    const loan = loanWith({ allocations: [first] });
    const issues = (change: GroupLoanAllocation, current = "2026-04", target: GroupLoan = loan) => {
      const r = appendGroupLoanAllocation(target, change, current);
      return r.ok ? [] : r.issues;
    };
    expect(issues({ ...second, effectivePeriod: "2026-03" })).toEqual(["allocation_retroactive"]);
    expect(issues({ ...second, effectivePeriod: "2026-01" }, "2026-01")).toEqual(["allocation_not_after_previous"]);
    expect(issues({ ...first, effectivePeriod: "2026-05" })).toEqual(["allocation_unchanged"]);
    expect(issues({ ...second, effectivePeriod: "2027-01" })).toEqual(["allocation_after_loan"]);
    expect(issues({ ...second, effectivePeriod: "2026-05", approvedBy: "" })).toEqual(["approval_required"]);
    expect(issues({ ...second, effectivePeriod: "2026-05", approvedAtMs: 0 })).toEqual(["approval_required"]);
    expect(issues({ ...second, effectivePeriod: "2026-05", memberIds: [] })).toEqual(["members_required"]);
    expect(issues({ ...second, effectivePeriod: "2026-05", savingsPerMember: -1 })).toEqual(["savings_invalid"]);
    expect(issues({ ...second, effectivePeriod: "2026-05" }, "2026-04", loanWith({ status: "closed" }))).toEqual([
      "loan_closed",
    ]);
    // A savings-only change is a real change.
    expect(issues({ ...first, effectivePeriod: "2026-05", savingsPerMember: 50 })).toEqual([]);
    // The first allocation must start with the loan.
    expect(issues({ ...first, effectivePeriod: "2026-02" }, "2026-01", loanWith({ allocations: [] }))).toEqual([
      "allocation_must_start_loan",
    ]);
  });

  it("initialGroupLoanAllocation: starts with the loan and covers every participant", () => {
    const terms = { participantCount: 3, firstPeriod: "2026-01" };
    const ok = initialGroupLoanAllocation(terms, { ...first, memberIds: ["c", "a", "b"] });
    expect(ok).toEqual({ ok: true, allocation: { ...first, memberIds: ["a", "b", "c"] } });
    const bad = initialGroupLoanAllocation(terms, { ...second, effectivePeriod: "2026-02" });
    expect(bad.ok ? [] : bad.issues).toEqual(["allocation_must_start_loan", "participants_mismatch"]);
  });
});

describe("groupLoanMemberDues (Phase 4F)", () => {
  const first: GroupLoanAllocation = { effectivePeriod: "2026-01", memberIds: ["a", "b", "c"], ...approval };
  const second: GroupLoanAllocation = { effectivePeriod: "2026-06", memberIds: ["a", "b"], ...approval };
  const fund = { purposes: [{ id: "loan", name: "Loan", cadence: "monthly" as const, loanId: "L1", loanRole: "repayment" as const }] };
  const contribution = (memberId: string, period: string, amount: number): GroupFundEvent => ({
    id: `c_${memberId}_${period}_${amount}`,
    fundId: "F1",
    kind: "contribution",
    amount,
    purposeId: "loan",
    memberId,
    date: `${period}-05`,
    period,
    createdAtMs: 1_700_000_000_000,
    actorUid: "admin-uid",
  });

  it("splits the month's installment across the allocation, never off purpose.expectedPerMember (unset for a loan purpose)", () => {
    const loan = loanWith({ allocations: [first] });
    const result = groupLoanMemberDues(loan, fund, [], "2026-01");
    expect(result.rows.map((r) => r.memberId)).toEqual(["a", "b", "c"]);
    expect(sumPaise(result.rows.map((r) => r.expected))).toBe(paise(loan.schedule[0].payment));
    expect(result.rows.every((r) => r.received === 0 && r.state === "unpaid")).toBe(true);
  });

  it("received comes from contribution/reversal events on the loan's own purpose, supporting several partial payments in one month", () => {
    const loan = loanWith({ allocations: [first] });
    const half = loan.schedule[0].payment / 3 / 2;
    const events = [contribution("a", "2026-01", half), contribution("a", "2026-01", half), contribution("b", "2026-01", loan.schedule[0].payment / 3)];
    const result = groupLoanMemberDues(loan, fund, events, "2026-01");
    const a = result.rows.find((r) => r.memberId === "a")!;
    const b = result.rows.find((r) => r.memberId === "b")!;
    const c = result.rows.find((r) => r.memberId === "c")!;
    expect(a.received).toBeCloseTo(half * 2, 2);
    expect(a.state).toBe("paid");
    expect(b.state).toBe("paid");
    expect(c.received).toBe(0);
    expect(c.state).toBe("unpaid");
    expect(result.collected).toBeCloseTo(a.received + b.received, 2);
  });

  it("a reversed contribution is not counted as received, and never marks the member paid", () => {
    const loan = loanWith({ allocations: [first] });
    const share = loan.schedule[0].payment / 3;
    const paid = contribution("a", "2026-01", share);
    const reversal: GroupFundEvent = { ...paid, id: "rev_1", kind: "reversal", reversedKind: "contribution", reversalOf: paid.id };
    const result = groupLoanMemberDues(loan, fund, [paid, reversal], "2026-01");
    const a = result.rows.find((r) => r.memberId === "a")!;
    expect(a.received).toBe(0);
    expect(a.state).toBe("unpaid");
  });

  it("respects effective-dated allocations: an appended change never moves an earlier month's dues", () => {
    const loan = loanWith({ allocations: [first] });
    const before = groupLoanMemberDues(loan, fund, [], "2026-02");
    const appended = appendGroupLoanAllocation(loan, { ...second, effectivePeriod: "2026-04" }, "2026-04");
    expect(appended.ok).toBe(true);
    if (!appended.ok) return;
    const after = { ...loan, allocations: appended.allocations };
    const stillBefore = groupLoanMemberDues(after, fund, [], "2026-02");
    expect(stillBefore.rows.map((r) => r.memberId)).toEqual(before.rows.map((r) => r.memberId));
    const changedMonth = groupLoanMemberDues(after, fund, [], "2026-04");
    expect(changedMonth.rows.map((r) => r.memberId)).toEqual(["a", "b"]); // "c" dropped by the new allocation
  });

  it("before the first allocation, no member owes anything — never a crash or a fabricated amount", () => {
    const loan = loanWith({ allocations: [] });
    const result = groupLoanMemberDues(loan, fund, [], "2026-01");
    expect(result).toEqual({ period: "2026-01", dues: null, rows: [], expectedTotal: 0, collected: 0, pending: 0 });
  });
});

describe("actual repayments", () => {
  it("validates the user's split against the amount and what is outstanding", () => {
    const v = (amount: number, principalPart: number, interestPart: number, outstanding = 10_000) =>
      validateGroupLoanRepayment({ amount, principalPart, interestPart }, outstanding);
    expect(v(5000, 4000, 1000)).toEqual([]);
    expect(v(1000, 0, 1000)).toEqual([]); // interest only
    expect(v(5000, 4000, 999.99)).toEqual(["split_mismatch"]);
    expect(v(5000, -1, 5001)).toEqual(["split_invalid"]);
    expect(v(5000, 4999.995, 0.005)).toEqual(["split_invalid"]);
    expect(v(5000.001, 4000, 1000)).toEqual(["amount_too_precise"]);
    expect(v(0, 0, 0)).toEqual(["amount_not_positive"]);
    expect(v(11_000, 10_000.01, 999.99)).toEqual(["exceeds_outstanding"]);
    expect(v(11_000, 10_000, 1000)).toEqual([]); // pays the loan off exactly
  });

  it("splitFromInterest: the rest of the amount is principal", () => {
    expect(splitFromInterest(8884.88, 1000, 100_000)).toEqual({
      ok: true,
      split: { amount: 8884.88, interestPart: 1000, principalPart: 7884.88 },
    });
    const tooMuch = splitFromInterest(100, 100.01, 1000);
    expect(tooMuch.ok ? [] : tooMuch.issues).toEqual(["split_invalid"]);
    const over = splitFromInterest(5000, 0, 100);
    expect(over.ok ? [] : over.issues).toEqual(["exceeds_outstanding"]);
  });

  it("applyGroupLoanRepayment and its undo are exact opposites", () => {
    const start = emptyGroupLoanTotals(120_000);
    const after = applyGroupLoanRepayment(start, { principalPart: 9462.19, interestPart: 1200 });
    expect(after).toEqual({ principalRepaid: 9462.19, interestPaid: 1200, outstanding: 110_537.81 });
    expect(applyGroupLoanRepayment(after, { principalPart: 9462.19, interestPart: 1200 }, -1)).toEqual(start);
  });
});

describe("rebuildGroupLoanTotals / reconcileGroupLoan", () => {
  const loan = loanWith();

  it("partial repayments in a month add up; nothing is assumed from the schedule", () => {
    const events = [
      repayment(4000, 2800, 1200, "2026-01-10"),
      repayment(6661.85, 6661.85, 0, "2026-01-28"),
    ];
    const { totals, invalidEventIds } = rebuildGroupLoanTotals(events, loan);
    expect(invalidEventIds).toEqual([]);
    expect(totals).toEqual({ principalRepaid: 9461.85, interestPaid: 1200, outstanding: 110_538.15 });
    // No events → nothing repaid, whatever the schedule says.
    expect(rebuildGroupLoanTotals([], loan).totals).toEqual(emptyGroupLoanTotals(120_000));
  });

  it("a reversal negates exactly the original repayment", () => {
    const a = repayment(5000, 3800, 1200, "2026-01-10");
    const b = repayment(3000, 3000, 0, "2026-02-10");
    const events = [a, b, reversalOf(b)];
    expect(rebuildGroupLoanTotals(events, loan).totals).toEqual(
      rebuildGroupLoanTotals([a], loan).totals
    );
    // A reversal without its own copy of the split uses the original's.
    const bare: GroupLoanEventLike = { id: "rev_x", kind: "reversal", reversalOf: b.id, reversedKind: "payout", amount: 3000, date: "2026-03-01" };
    expect(rebuildGroupLoanTotals([a, b, bare], loan).totals).toEqual(rebuildGroupLoanTotals([a], loan).totals);
  });

  it("ignores other loans, plain payouts and contributions", () => {
    const events: GroupLoanEventLike[] = [
      repayment(5000, 3800, 1200, "2026-01-10"),
      repayment(9999, 9999, 0, "2026-01-11", { loanId: "OTHER" }),
      { id: "plain", kind: "payout", amount: 700, date: "2026-01-12" },
      { id: "c1", kind: "contribution", amount: 2961.63, date: "2026-01-05", loanId: "L1" },
      reversalOf({ id: "zz", kind: "payout", amount: 9999, date: "2026-01-11", loanId: "OTHER", principalPart: 9999, interestPart: 0 }),
    ];
    const r = rebuildGroupLoanTotals(events, loan);
    expect(r.totals).toEqual({ principalRepaid: 3800, interestPaid: 1200, outstanding: 116_200 });
    expect(r.invalidEventIds).toEqual([]);
  });

  it("flags, never guesses, malformed rows", () => {
    const good = repayment(5000, 3800, 1200, "2026-01-10");
    const events: GroupLoanEventLike[] = [
      good,
      repayment(5000, 3000, 1000, "2026-01-11"), // split doesn't add up
      { id: "nosplit", kind: "payout", amount: 100, date: "2026-01-12", loanId: "L1" },
      reversalOf({ ...good, id: "unknown" }), // target not in history
      reversalOf(good),
      { ...reversalOf(good), id: "rev_again" }, // second undo of the same repayment
    ];
    const r = rebuildGroupLoanTotals(events, loan);
    expect(r.totals).toEqual(emptyGroupLoanTotals(120_000));
    expect(r.invalidEventIds).toEqual([events[1].id, "nosplit", "rev_unknown", "rev_again"]);
  });

  it("reconcile: stored totals that match the history report nothing", () => {
    const events = [repayment(5000, 3800, 1200, "2026-01-10"), repayment(10_661.85, 9461.85, 1200, "2026-02-10")];
    const totals = rebuildGroupLoanTotals(events, loan).totals;
    expect(reconcileGroupLoan({ ...loan, totals }, events)).toEqual([]);
  });

  it("reconcile: reports drifted totals, over-repayment and uncountable events", () => {
    const events = [repayment(5000, 3800, 1200, "2026-01-10")];
    const drifted = { ...loan, totals: { principalRepaid: 3800, interestPaid: 1000, outstanding: 116_200 } };
    expect(reconcileGroupLoan(drifted, events)).toEqual([{ field: "totals.interestPaid", stored: 1000, expected: 1200 }]);

    const small = { ...loan, interestBearingPrincipal: 1000, totals: { principalRepaid: 1500, interestPaid: 0, outstanding: -500 } };
    expect(reconcileGroupLoan(small, [repayment(1500, 1500, 0, "2026-01-10")])).toEqual([
      { field: "totals.outstanding.belowZero", stored: -500, expected: 0 },
    ]);

    const bad = repayment(5000, 3000, 1000, "2026-01-10");
    expect(reconcileGroupLoan(loan, [bad])).toEqual([{ field: `events.${bad.id}`, stored: 5000, expected: 4000 }]);
  });
});

describe("compareScheduleToActual", () => {
  const loan = loanWith();

  it("puts actual repayments beside the frozen projection, month by month", () => {
    const jan1 = repayment(4000, 2800, 1200, "2026-01-10");
    const jan2 = repayment(6661.85, 6661.85, 0, "2026-01-28");
    const mar = repayment(5000, 4000, 1000, "2026-03-05");
    const late = repayment(2000, 2000, 0, "2027-02-01"); // after the schedule
    const { rows, outsideSchedule } = compareScheduleToActual(loan, [jan1, jan2, mar, reversalOf(mar, "2026-04-02"), late]);

    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatchObject({ period: "2026-01", actualPaid: 10_661.85, actualPrincipal: 9461.85, actualInterest: 1200 });
    expect(rows[0].variance).toBe(Math.round((10_661.85 - loan.schedule[0].payment) * 100) / 100);
    // February: nothing recorded — shown as unpaid, never assumed paid.
    expect(rows[1]).toMatchObject({ period: "2026-02", actualPaid: 0, variance: -loan.schedule[1].payment });
    // The March repayment was undone in April: it nets out in March, not April.
    expect(rows[2].actualPaid).toBe(0);
    expect(rows[3].actualPaid).toBe(0);
    expect(outsideSchedule).toEqual([{ period: "2027-02", actualPaid: 2000, actualPrincipal: 2000, actualInterest: 0 }]);
    // The projection itself is untouched.
    expect(rows.map((r) => r.projectedPayment)).toEqual(loan.schedule.map((r) => r.payment));
  });

  it("an explicit period on the event wins over its date", () => {
    const e = repayment(1000, 1000, 0, "2026-02-01", { period: "2026-01" });
    const { rows } = compareScheduleToActual(loan, [e]);
    expect(rows[0].actualPaid).toBe(1000);
    expect(rows[1].actualPaid).toBe(0);
  });
});
