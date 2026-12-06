import { describe, expect, it } from "vitest";

import {
  INTEREST_CREDIT_SOURCE,
  isInterestCreditEntrySource,
  savingsInterestToggleError,
} from "./accountEntrySources";

describe("isInterestCreditEntrySource", () => {
  it("is true only for the interest_credit source", () => {
    expect(isInterestCreditEntrySource(INTEREST_CREDIT_SOURCE)).toBe(true);
    expect(isInterestCreditEntrySource("manual")).toBe(false);
    expect(isInterestCreditEntrySource(undefined)).toBe(false);
  });
});

// SPENDLY-801 bug: a user could turn "Daily interest crediting" on, save,
// and never see a credit — because the daily job's eligibility gate
// (scripts/lib/savingsInterestDailyCore.ts's `eligible()`) silently requires
// a rate > 0 AND a non-empty effective date, and the UI let the toggle save
// without either. This guard is what EditAccountModal calls at save time so
// that case is caught with a message instead of a silent no-op.
describe("savingsInterestToggleError", () => {
  it("allows the toggle off regardless of rate/date", () => {
    expect(savingsInterestToggleError(false, "", "")).toBeNull();
    expect(savingsInterestToggleError(false, "not-a-number", "")).toBeNull();
  });

  it("requires a positive numeric rate when enabled", () => {
    expect(savingsInterestToggleError(true, "", "2026-12-06")).toMatch(/rate/i);
    expect(savingsInterestToggleError(true, "0", "2026-12-06")).toMatch(/rate/i);
    expect(savingsInterestToggleError(true, "-1", "2026-12-06")).toMatch(/rate/i);
    expect(savingsInterestToggleError(true, "abc", "2026-12-06")).toMatch(/rate/i);
  });

  it("requires a non-empty effective date when enabled", () => {
    expect(savingsInterestToggleError(true, "6", "")).toMatch(/date/i);
    expect(savingsInterestToggleError(true, "6", "   ")).toMatch(/date/i);
  });

  it("passes when enabled with a positive rate and a set date", () => {
    expect(savingsInterestToggleError(true, "6", "2026-12-06")).toBeNull();
  });
});
