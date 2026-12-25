import { describe, expect, it } from "vitest";

import { guardGroupLoanAdvanceOp, requestKeyOf } from "./groupLoanAdvanceGuard";
import type { GroupLoanAdvanceOpRequest } from "./groupLoanAdvanceOpsCore";

// Group Loan Phase 6B (docs/GROUP_LOAN_PHASE_6B.md) removed the third mode,
// `repay_with_advance` — `REVERSE` (any surviving mode is equally fine for
// exercising this mode-agnostic guard) replaces it throughout this file.
const REVERSE: GroupLoanAdvanceOpRequest = { mode: "reverse_repayment", fundId: "f1", loanId: "L1", targetEventId: "r1", date: "2026-02-01" };
const CORRECT: GroupLoanAdvanceOpRequest = {
  mode: "correct_repayment",
  fundId: "f1",
  loanId: "L1",
  targetEventId: "rAll",
  date: "2026-03-01",
  replacement: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc" },
};

describe("requestKeyOf", () => {
  it("is the target event id (the thing being acted on, not a new id)", () => {
    expect(requestKeyOf(REVERSE)).toBe("r1");
    expect(requestKeyOf(CORRECT)).toBe("rAll");
  });
});

describe("guardGroupLoanAdvanceOp", () => {
  it("refuses when there is no signed-in user", () => {
    expect(guardGroupLoanAdvanceOp({ uid: null, isOnline: true, inFlight: new Set() }, REVERSE)).toEqual({
      ok: false,
      status: 401,
      message: "Sign in first.",
    });
  });

  it("refuses immediately when offline — never attempts the network call (that's the caller's job to skip)", () => {
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: false, inFlight: new Set() }, REVERSE)).toEqual({
      ok: false,
      status: "network",
      message: "You're offline. Connect to the internet and try again.",
    });
  });

  it("refuses a duplicate submission of the same request while one is already in flight", () => {
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: true, inFlight: new Set(["r1"]) }, REVERSE)).toEqual({
      ok: false,
      status: 409,
      message: "Already submitting this. Please wait.",
    });
  });

  it("allows two different requests in flight at once", () => {
    const other: GroupLoanAdvanceOpRequest = { ...REVERSE, targetEventId: "r2" };
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: true, inFlight: new Set(["r1"]) }, other)).toEqual({ ok: true });
  });

  it("passes when signed in, online, and not already in flight", () => {
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: true, inFlight: new Set() }, REVERSE)).toEqual({ ok: true });
  });

  it("checks sign-in before offline before duplicate (order matters for a clear single message)", () => {
    // Offline AND not signed in: sign-in wins, since that's the more fundamental problem.
    expect(guardGroupLoanAdvanceOp({ uid: null, isOnline: false, inFlight: new Set() }, REVERSE).ok).toBe(false);
    const result = guardGroupLoanAdvanceOp({ uid: null, isOnline: false, inFlight: new Set() }, REVERSE);
    if (!result.ok) expect(result.status).toBe(401);
  });
});
