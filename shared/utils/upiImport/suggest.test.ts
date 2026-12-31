import { describe, expect, it } from "vitest";

import type { MerchantOverride } from "../../types/merchant";
import { importMerchantText, suggestForImport } from "./suggest";

describe("suggestForImport", () => {
  it("maps known merchants to their registry category (Swiggy, Uber, Amazon, Apollo, Netflix)", () => {
    const cases: Array<[string, string]> = [
      ["Swiggy", "Food"],
      ["Zomato", "Food"],
      ["Uber", "Transport"],
      ["Ola", "Transport"],
      ["Amazon", "Shopping"],
      ["Flipkart", "Shopping"],
      ["Apollo Pharmacy", "Health"],
      ["Netflix", "Entertainment"],
    ];
    for (const [name, categoryPrefix] of cases) {
      const s = suggestForImport({ merchantName: name, upiId: null, direction: "expense", note: null });
      expect(s.category, name).toMatch(new RegExp(`^${categoryPrefix}`));
      expect(s.subcategory, name).toBeTruthy();
      expect(["high", "medium"]).toContain(s.confidence);
      expect(s.provenance).toBe("merchant");
      expect(s.merchantId, name).toBeTruthy();
    }
  });

  it("recognises a merchant from its UPI id when the name is missing", () => {
    const s = suggestForImport({ merchantName: null, upiId: "swiggy@upi", direction: "expense", note: null });
    expect(s.merchantName).toBe("Swiggy");
    expect(s.category).toMatch(/^Food/);
  });

  it("falls back to the note keywords for an unknown merchant", () => {
    const s = suggestForImport({ merchantName: "Ravi Medicals", upiId: "ravimed@okaxis", direction: "expense", note: "medicines" });
    expect(s.provenance).toBe("note");
    expect(s.confidence).toBe("low");
    expect(s.category).toBeTruthy();
    expect(s.merchantName).toBe("Ravi Medicals");
  });

  it("suggests nothing for an unknown person with no hint", () => {
    const s = suggestForImport({ merchantName: "Ramesh Kumar", upiId: "ramesh.k@ybl", direction: "expense", note: null });
    expect(s.category).toBeNull();
    expect(s.subcategory).toBeNull();
    expect(s.confidence).toBe("none");
    expect(s.merchantName).toBe("Ramesh Kumar");
  });

  it("uses the user's own alias correction first", () => {
    const override: MerchantOverride = {
      id: "o1",
      kind: "alias",
      refKey: "rameshkumar",
      customName: "Ramesh (milk)",
      category: "Food & Groceries",
      subcategory: "Milk & Dairy",
      createdAtMs: 1,
      updatedAtMs: 1,
    };
    const s = suggestForImport({ merchantName: "Ramesh Kumar", upiId: null, direction: "expense", note: null }, [override]);
    expect(s.provenance).toBe("user_override");
    expect(s.category).toBe("Food & Groceries");
    expect(s.subcategory).toBe("Milk & Dairy");
    expect(s.merchantName).toBe("Ramesh (milk)");
  });

  it("an income gets a source, never an expense category", () => {
    const s = suggestForImport({ merchantName: "Ravi Kumar", upiId: null, direction: "income", note: null });
    expect(s.incomeSource).toBe("Other Income");
    expect(s.category).toBeNull();
  });

  it("builds the resolver text from the name and the VPA", () => {
    expect(importMerchantText({ merchantName: "Swiggy", upiId: "swiggy@upi" })).toBe("Swiggy swiggy@upi");
    expect(importMerchantText({ merchantName: null, upiId: null })).toBe("");
  });
});
