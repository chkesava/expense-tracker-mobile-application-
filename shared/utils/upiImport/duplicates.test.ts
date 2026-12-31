import { describe, expect, it } from "vitest";

import { hardDuplicates, hasHardDuplicate, normalizeReferenceId, softDuplicates } from "./duplicates";

const expense = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  amount: 450,
  date: "2026-12-30",
  note: "Swiggy",
  ...over,
});
const income = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  amount: 2000,
  date: "2026-12-30",
  source: "Other",
  note: "Ravi Kumar",
  ...over,
});

describe("normalizeReferenceId", () => {
  it("compares references case- and separator-insensitively, and ignores short junk", () => {
    expect(normalizeReferenceId("6360-1234-5678")).toBe("636012345678");
    expect(normalizeReferenceId("t2612301015123456789012")).toBe("T2612301015123456789012");
    expect(normalizeReferenceId("abc")).toBeNull();
    expect(normalizeReferenceId(null)).toBeNull();
  });
});

describe("hardDuplicates", () => {
  it("Scenario 7: the same reference id already saved is a hard duplicate", () => {
    const matches = hardDuplicates(
      { referenceId: "636012345678" },
      { expenses: [expense({ upiReferenceId: "636012345678" })], incomes: [] },
    );
    expect(matches).toEqual([
      { strength: "hard", kind: "expense", id: "e1", amount: 450, date: "2026-12-30", label: "Swiggy", referenceId: "636012345678" },
    ]);
    expect(hasHardDuplicate(matches)).toBe(true);
  });

  it("matches across incomes too, and ignores soft-deleted rows", () => {
    const matches = hardDuplicates(
      { referenceId: "636012345678" },
      {
        expenses: [expense({ upiReferenceId: "636012345678", deletedAt: "2026-12-31T00:00:00Z" })],
        incomes: [income({ upiReferenceId: "6360 1234 5678" })],
      },
    );
    expect(matches.map((m) => m.kind)).toEqual(["income"]);
  });

  it("without a reference there is nothing to compare", () => {
    expect(hardDuplicates({ referenceId: null }, { expenses: [expense({ upiReferenceId: "636012345678" })], incomes: [] })).toEqual([]);
  });
});

describe("softDuplicates", () => {
  const tx = { amount: 450, date: "2026-12-30", direction: "expense" as const, merchantName: "Swiggy", referenceId: null };

  it("warns on the same amount, date and counterparty with no reference to compare", () => {
    const matches = softDuplicates(tx, { expenses: [expense()], incomes: [] });
    expect(matches).toHaveLength(1);
    expect(matches[0].strength).toBe("soft");
    expect(hasHardDuplicate(matches)).toBe(false);
  });

  it("does not warn for a different merchant, amount or date", () => {
    expect(softDuplicates(tx, { expenses: [expense({ note: "Zomato order" })], incomes: [] })).toEqual([]);
    expect(softDuplicates(tx, { expenses: [expense({ amount: 451 })], incomes: [] })).toEqual([]);
    expect(softDuplicates(tx, { expenses: [expense({ date: "2026-12-29" })], incomes: [] })).toEqual([]);
  });

  it("a saved row with a different reference is a different payment, not a duplicate", () => {
    const withRef = { ...tx, referenceId: "636000000001" };
    expect(softDuplicates(withRef, { expenses: [expense({ upiReferenceId: "636000000002" })], incomes: [] })).toEqual([]);
  });

  it("never repeats a hard match as a soft one", () => {
    const withRef = { ...tx, referenceId: "636000000001" };
    expect(softDuplicates(withRef, { expenses: [expense({ upiReferenceId: "636000000001" })], incomes: [] })).toEqual([]);
  });

  it("an unknown counterparty on either side still warns (better a warning than a silent double)", () => {
    expect(softDuplicates({ ...tx, merchantName: null }, { expenses: [expense()], incomes: [] })).toHaveLength(1);
    expect(softDuplicates(tx, { expenses: [expense({ note: "" })], incomes: [] })).toHaveLength(1);
  });

  it("is direction-aware: an income import only looks at incomes", () => {
    const incomeTx = { amount: 2000, date: "2026-12-30", direction: "income" as const, merchantName: "Ravi Kumar", referenceId: null };
    const matches = softDuplicates(incomeTx, { expenses: [expense({ amount: 2000 })], incomes: [income()] });
    expect(matches.map((m) => m.kind)).toEqual(["income"]);
  });

  it("needs an amount and a date", () => {
    expect(softDuplicates({ ...tx, amount: null }, { expenses: [expense()], incomes: [] })).toEqual([]);
    expect(softDuplicates({ ...tx, date: null }, { expenses: [expense()], incomes: [] })).toEqual([]);
  });
});
