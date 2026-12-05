import { describe, expect, it } from "vitest";
import type { Account } from "../../shared/types/expense";
import {
  dailyRate,
  planSavingsInterestWrites,
  type SavingsAccountRow,
} from "./savingsInterestDailyCore";

const SAVINGS_TYPE_ID = "type-savings";
const CREDIT_CARD_TYPE_ID = "type-credit-card";
const CASH_TYPE_ID = "type-cash";
const WALLET_TYPE_ID = "type-wallet";
const OTHER_TYPE_ID = "type-other";

const TYPE_NAMES: Record<string, string> = {
  [SAVINGS_TYPE_ID]: "Savings Account",
  [CREDIT_CARD_TYPE_ID]: "Credit Card",
  [CASH_TYPE_ID]: "Cash",
  [WALLET_TYPE_ID]: "UPI Wallet",
  [OTHER_TYPE_ID]: "Something Else",
};

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: "acc1",
    name: "Test Savings",
    typeId: SAVINGS_TYPE_ID,
    currentBalance: 100000,
    interestEnabled: true,
    annualInterestRate: 6,
    interestEffectiveStartDate: "2026-01-01",
    ...overrides,
  };
}

function plan(accounts: SavingsAccountRow[], today: string) {
  return planSavingsInterestWrites("u1", accounts, TYPE_NAMES, today);
}

function entryPath(accountId: string, date: string): string {
  return `users/u1/accountEntries/interest_${accountId}_${date}`;
}

describe("dailyRate", () => {
  it("is a fixed 365-day basis, not leap-year adjusted", () => {
    const rate = dailyRate(6);
    expect(rate).toBeCloseTo(0.06 / 365, 12);
    // A leap day gets no special treatment -- the same factor applies.
    expect(dailyRate(6)).toBe(rate);
  });
});

describe("planSavingsInterestWrites", () => {
  it("credits nothing on the account's own effective start day", () => {
    const { writes, credited } = plan([{ id: "acc1", data: account() }], "2026-01-01");
    expect(writes).toEqual([]);
    expect(credited).toBe(0);
  });

  it("first-day credit is approximately balance x annualRate/365 for a 6% rate (ticket's own example)", () => {
    const data = account({ lastInterestCreditedDate: "2026-01-09" });
    const { writes, credited } = plan([{ id: "acc1", data }], "2026-01-10");
    expect(credited).toBe(1);
    const expected = Math.round(100000 * (0.06 / 365) * 100) / 100;
    const write = writes.find((w) => w.path === entryPath("acc1", "2026-01-10"));
    expect(write).toMatchObject({
      kind: "set",
      data: { amount: expected, direction: "credit", source: "interest_credit", accountId: "acc1" },
    });
  });

  it("does nothing once already credited through today (idempotent same-day rerun)", () => {
    const data = account({ lastInterestCreditedDate: "2026-01-10" });
    const { writes, credited } = plan([{ id: "acc1", data }], "2026-01-10");
    expect(writes).toEqual([]);
    expect(credited).toBe(0);
  });

  it("produces the same deterministic doc id on every call, so a retry/rerun never duplicates", () => {
    const data = account({ lastInterestCreditedDate: "2026-01-09" });
    const first = plan([{ id: "acc1", data }], "2026-01-10");
    const second = plan([{ id: "acc1", data }], "2026-01-10");
    expect(first.writes).toEqual(second.writes);
    expect(first.writes.filter((w) => w.kind === "set")).toHaveLength(1);
  });

  it("backfills every missed day, capped at 60, using TODAY's balance for each one (not a historical replay)", () => {
    // No lastInterestCreditedDate: first-ever run, 9 days after the start date.
    const data = account();
    const { writes } = plan([{ id: "acc1", data }], "2026-01-10");
    const logWrites = writes.filter((w) => w.kind === "set");
    expect(logWrites.map((w) => w.path).sort()).toEqual(
      ["2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06",
       "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-10"].map((d) => entryPath("acc1", d))
    );
    // Documented trade-off: every backfilled day uses today's currentBalance,
    // not a reconstructed historical balance -- so every entry's amount is
    // identical, not individually compounded day by day.
    const amounts = logWrites.map((w) => (w.data as { amount: number }).amount);
    expect(new Set(amounts).size).toBe(1);
    expect(amounts[0]).toBe(Math.round(100000 * (0.06 / 365) * 100) / 100);
  });

  it("caps backfill at 60 days so a very old first run doesn't blow the batch limit", () => {
    const data = account({ interestEffectiveStartDate: "2025-01-01" });
    const { writes } = plan([{ id: "acc1", data }], "2026-06-01");
    const logWrites = writes.filter((w) => w.kind === "set");
    expect(logWrites.length).toBeLessThanOrEqual(60);
    expect(writes.some((w) => w.path === entryPath("acc1", "2026-06-01"))).toBe(true);
  });

  it("skips a zero balance: amount is zero, so no document is written at all", () => {
    const data = account({ currentBalance: 0, lastInterestCreditedDate: "2026-01-09" });
    const { writes, credited } = plan([{ id: "acc1", data }], "2026-01-10");
    expect(writes).toEqual([]);
    expect(credited).toBe(0);
  });

  it("rounds to the nearest cent", () => {
    const data = account({ currentBalance: 1000, annualInterestRate: 7, lastInterestCreditedDate: "2026-01-09" });
    const { writes } = plan([{ id: "acc1", data }], "2026-01-10");
    const write = writes.find((w) => w.path === entryPath("acc1", "2026-01-10"));
    const raw = 1000 * dailyRate(7);
    expect((write?.data as { amount: number }).amount).toBe(Math.round(raw * 100) / 100);
  });

  it("skips an untrusted (needs_reconciliation) balance -- never compounds on a figure flagged for review", () => {
    const data = account({
      lastInterestCreditedDate: "2026-01-09",
      balanceReconciliationStatus: "needs_reconciliation",
    });
    const { writes } = plan([{ id: "acc1", data }], "2026-01-10");
    expect(writes).toEqual([]);
  });

  it("skips disabled, zero/negative/non-numeric rate, and missing/future effective-date accounts", () => {
    const disabled = account({ id: "a1", interestEnabled: false, lastInterestCreditedDate: "2026-01-09" });
    const zeroRate = account({ id: "a2", annualInterestRate: 0, lastInterestCreditedDate: "2026-01-09" });
    const negativeRate = account({ id: "a3", annualInterestRate: -1, lastInterestCreditedDate: "2026-01-09" });
    const noRate = account({ id: "a4", annualInterestRate: undefined, lastInterestCreditedDate: "2026-01-09" });
    const noStartDate = account({ id: "a5", interestEffectiveStartDate: undefined, lastInterestCreditedDate: "2026-01-09" });
    const futureStart = account({ id: "a6", interestEffectiveStartDate: "2026-02-01" });
    const { writes } = plan(
      [
        { id: "a1", data: disabled },
        { id: "a2", data: zeroRate },
        { id: "a3", data: negativeRate },
        { id: "a4", data: noRate },
        { id: "a5", data: noStartDate },
        { id: "a6", data: futureStart },
      ],
      "2026-01-10"
    );
    expect(writes).toEqual([]);
  });

  it("skips accounts whose catalog type is not savings_account/salary_account", () => {
    const creditCard = account({ id: "cc", typeId: CREDIT_CARD_TYPE_ID, lastInterestCreditedDate: "2026-01-09" });
    const cash = account({ id: "cash", typeId: CASH_TYPE_ID, lastInterestCreditedDate: "2026-01-09" });
    const wallet = account({ id: "wallet", typeId: WALLET_TYPE_ID, lastInterestCreditedDate: "2026-01-09" });
    const other = account({ id: "other", typeId: OTHER_TYPE_ID, lastInterestCreditedDate: "2026-01-09" });
    const { writes } = plan(
      [
        { id: "cc", data: creditCard },
        { id: "cash", data: cash },
        { id: "wallet", data: wallet },
        { id: "other", data: other },
      ],
      "2026-01-10"
    );
    expect(writes).toEqual([]);
  });

  it("is eligible on a salary_account catalog type too", () => {
    const salaryTypeId = "type-salary";
    const data = account({ typeId: salaryTypeId, lastInterestCreditedDate: "2026-01-09" });
    const { credited } = planSavingsInterestWrites(
      "u1",
      [{ id: "acc1", data }],
      { ...TYPE_NAMES, [salaryTypeId]: "Salary Account" },
      "2026-01-10"
    );
    expect(credited).toBe(1);
  });

  it("bumps lastInterestCreditedDate to the last day actually written", () => {
    const data = account({ lastInterestCreditedDate: "2026-01-09" });
    const { writes } = plan([{ id: "acc1", data }], "2026-01-10");
    const bookmarkWrite = writes.find((w) => w.path === "users/u1/accounts/acc1");
    expect(bookmarkWrite).toMatchObject({ kind: "update", data: { lastInterestCreditedDate: "2026-01-10" } });
  });
});
