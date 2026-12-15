import { describe, expect, it } from "vitest";

import type { GroupLoan } from "../types/groupFundLoan";
import { groupLoanAdvanceOwed, totalGroupLoanAdvancesOwed } from "./groupLoanMath";
import { composeNetWorth, type NetWorthInputs } from "./netWorth";
import { buildRunwaySources, type RunwaySourcesInput } from "./runwaySources";

/**
 * Group Loan Phase 2.2 — docs/GROUP_LOAN_PHASE_2_2.md:
 *   §2 "Owed to you by group funds" in personal net worth
 *   §3 a group loan is never the organiser's personal liability
 */

const typeMap = new Map([["t-bank", "Savings Bank"]]);
const account = (id: string, balance: number) =>
  ({ id, name: id, typeId: "t-bank", openingBalance: balance, currentBalance: balance, createdAt: "2026-01-01T00:00:00.000Z" }) as unknown as NetWorthInputs["accounts"][number];

function inputs(over: Partial<RunwaySourcesInput> = {}): RunwaySourcesInput {
  return {
    accounts: [account("hdfc", 50_000)],
    typeMap,
    expenses: [],
    incomes: [],
    payments: [],
    bills: [],
    entries: [],
    transfers: [],
    borrowings: [],
    borrowingRepayments: [],
    receivables: [],
    receivableRepayments: [],
    borrowingOutstanding: 0,
    receivableOutstanding: 0,
    investments: [],
    holdings: [],
    quotes: new Map(),
    investmentCashBalance: 0,
    epfValue: 0,
    epfUnreconciledCount: 0,
    today: "2026-02-15",
    displayCurrency: "INR",
    overrides: [],
    ...over,
  };
}

const loanTotals = (totals: Partial<GroupLoan["totals"]>): Pick<GroupLoan, "totals"> => ({
  totals: { principalRepaid: 0, interestPaid: 0, outstanding: 0, ...totals },
});

describe("advances owed to the organiser", () => {
  it("is advanced − advanceRepaid per loan, summed across open and closed loans, never negative", () => {
    expect(groupLoanAdvanceOwed(loanTotals({ advanced: 3000, advanceRepaid: 1000 }))).toBe(2000);
    expect(groupLoanAdvanceOwed(loanTotals({}))).toBe(0);
    expect(groupLoanAdvanceOwed(loanTotals({ advanced: 100, advanceRepaid: 150 }))).toBe(0);
    expect(
      totalGroupLoanAdvancesOwed([
        loanTotals({ advanced: 3000, advanceRepaid: 1000 }),
        loanTotals({ advanced: 0.1, advanceRepaid: 0 }),
        loanTotals({ advanced: 0.2, advanceRepaid: 0 }),
      ])
    ).toBe(2000.3);
    expect(totalGroupLoanAdvancesOwed([])).toBe(0);
  });

  it("ignores the loan's outstanding principal (the group's debt, not the organiser's)", () => {
    expect(totalGroupLoanAdvancesOwed([loanTotals({ outstanding: 500_000, principalRepaid: 0 })])).toBe(0);
  });
});

describe("net worth: Owed to you by group funds", () => {
  it("adds outstanding advances as an asset", () => {
    const nw = composeNetWorth(inputs({ groupFundAdvancesOwed: 3000 }));
    expect(nw.groupFundAdvanceAssets).toBe(3000);
    expect(nw.groupFundAdvancesUnknown).toBe(false);
    expect(nw.totalAssets).toBe(53_000);
    expect(nw.totalLiabilities).toBe(0);
    expect(nw.totalNetWorth).toBe(53_000);
  });

  it("counts the advance exactly once through its whole life (no double count with the balance or held money)", () => {
    // Before: ₹50,000 of the user's own money + ₹7,000 of members' dues in HDFC, held for the group.
    const before = composeNetWorth(inputs({ accounts: [account("hdfc", 57_000)], groupFundHeld: 7000 }));
    // The bank took ₹10,000 (₹7,000 dues + ₹3,000 organiser advance): balance −10,000, held 0, owed 3,000.
    const afterRepayment = composeNetWorth(
      inputs({ accounts: [account("hdfc", 47_000)], groupFundHeld: 0, groupFundAdvancesOwed: 3000 })
    );
    // Members later pay ₹3,000 more into HDFC: held 3,000, still owed 3,000.
    const afterDues = composeNetWorth(inputs({ accounts: [account("hdfc", 50_000)], groupFundHeld: 3000, groupFundAdvancesOwed: 3000 }));
    // The group pays the advance back: no balance change; held 0, owed 0.
    const afterPayBack = composeNetWorth(inputs({ accounts: [account("hdfc", 50_000)], groupFundHeld: 0, groupFundAdvancesOwed: 0 }));
    for (const nw of [before, afterRepayment, afterDues, afterPayBack]) expect(nw.totalNetWorth).toBe(50_000);
    // Without the new line, the advance would have looked like a ₹3,000 loss.
    const withoutLine = composeNetWorth(inputs({ accounts: [account("hdfc", 47_000)], groupFundHeld: 0 }));
    expect(withoutLine.totalNetWorth).toBe(47_000);
  });

  it("flags advances that couldn't be loaded instead of counting them as 0", () => {
    const nw = composeNetWorth(inputs({ groupFundAdvancesOwed: null }));
    expect(nw.groupFundAdvancesUnknown).toBe(true);
    expect(nw.groupFundAdvanceAssets).toBe(0);
    expect(nw.totalNetWorth).toBe(50_000);
  });

  it("never goes below zero", () => {
    expect(composeNetWorth(inputs({ groupFundAdvancesOwed: -500 })).groupFundAdvanceAssets).toBe(0);
  });

  it("without the input, every existing figure is exactly as before", () => {
    const base = inputs({ borrowingOutstanding: 10_000, receivableOutstanding: 2000, groupFundHeld: 7000 });
    const omitted = composeNetWorth(base);
    const zero = composeNetWorth({ ...base, groupFundAdvancesOwed: 0 });
    expect(zero).toEqual(omitted);
    expect(omitted).toMatchObject({
      liquidBankAssets: 50_000,
      receivableAssets: 2000,
      borrowingLiabilities: 10_000,
      groupFundLiabilities: 7000,
      groupFundAdvanceAssets: 0,
      groupFundAdvancesUnknown: false,
      totalAssets: 52_000,
      totalLiabilities: 17_000,
      totalNetWorth: 35_000,
    });
  });
});

describe("a group loan is not a personal liability", () => {
  it("a large outstanding group loan leaves personal liabilities and net worth untouched", () => {
    const loans = [loanTotals({ outstanding: 480_000, principalRepaid: 20_000 })];
    const withLoan = composeNetWorth(inputs({ borrowingOutstanding: 10_000, groupFundAdvancesOwed: totalGroupLoanAdvancesOwed(loans) }));
    const without = composeNetWorth(inputs({ borrowingOutstanding: 10_000 }));
    expect(withLoan.totalLiabilities).toBe(without.totalLiabilities);
    expect(withLoan.borrowingLiabilities).toBe(10_000);
    expect(withLoan.totalNetWorth).toBe(without.totalNetWorth);
  });
});

describe("runway", () => {
  it("lists outstanding advances as owed to you, but doesn't count them as spendable", () => {
    const without = buildRunwaySources(inputs());
    const withAdvance = buildRunwaySources(inputs({ groupFundAdvancesOwed: 3000 }));
    const line = withAdvance.resources.find((r) => r.refId === "groupFundAdvances");
    expect(line).toMatchObject({ kind: "receivable", label: "Owed to you by group funds", amount: 3000, included: false });
    expect(withAdvance.notCounted).toContainEqual(line);
    expect(withAdvance.liquidTotal).toBe(without.liquidTotal);
  });

  it("without advances, runway sources are exactly as before", () => {
    expect(buildRunwaySources(inputs({ groupFundAdvancesOwed: 0 }))).toEqual(buildRunwaySources(inputs()));
    expect(buildRunwaySources(inputs({ groupFundAdvancesOwed: null }))).toEqual(buildRunwaySources(inputs()));
  });
});
