import { describe, expect, it } from "vitest";

import { guardGroupLoanAdvanceOp, requestKeyOf } from "./groupLoanAdvanceGuard";
import type { GroupLoanAdvanceOpRequest } from "./groupLoanAdvanceOpsCore";

const REPAY: GroupLoanAdvanceOpRequest = {
  mode: "repay_with_advance",
  fundId: "f1",
  loanId: "L1",
  eventId: "r1",
  input: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc", advance: 3000 },
};
const REVERSE: GroupLoanAdvanceOpRequest = { mode: "reverse_repayment", fundId: "f1", loanId: "L1", targetEventId: "r1", date: "2026-02-01" };

describe("requestKeyOf", () => {
  it("is the repayment's own event id for repay_with_advance", () => {
    expect(requestKeyOf(REPAY)).toBe("r1");
  });
  it("is the target event id for reverse/correct (the thing being acted on, not a new id)", () => {
    expect(requestKeyOf(REVERSE)).toBe("r1");
    expect(
      requestKeyOf({ mode: "correct_repayment", fundId: "f1", loanId: "L1", targetEventId: "rAll", date: "2026-03-01", replacement: REPAY.input })
    ).toBe("rAll");
  });
});

describe("guardGroupLoanAdvanceOp", () => {
  it("refuses when there is no signed-in user", () => {
    expect(guardGroupLoanAdvanceOp({ uid: null, isOnline: true, inFlight: new Set() }, REPAY)).toEqual({
      ok: false,
      status: 401,
      message: "Sign in first.",
    });
  });

  it("refuses immediately when offline — never attempts the network call (that's the caller's job to skip)", () => {
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: false, inFlight: new Set() }, REPAY)).toEqual({
      ok: false,
      status: "network",
      message: "You're offline. Connect to the internet and try again.",
    });
  });

  it("refuses a duplicate submission of the same request while one is already in flight", () => {
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: true, inFlight: new Set(["r1"]) }, REPAY)).toEqual({
      ok: false,
      status: 409,
      message: "Already submitting this. Please wait.",
    });
  });

  it("allows two different requests in flight at once", () => {
    const other: GroupLoanAdvanceOpRequest = { ...REPAY, eventId: "r2" };
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: true, inFlight: new Set(["r1"]) }, other)).toEqual({ ok: true });
  });

  it("passes when signed in, online, and not already in flight", () => {
    expect(guardGroupLoanAdvanceOp({ uid: "u1", isOnline: true, inFlight: new Set() }, REPAY)).toEqual({ ok: true });
  });

  it("checks sign-in before offline before duplicate (order matters for a clear single message)", () => {
    // Offline AND not signed in: sign-in wins, since that's the more fundamental problem.
    expect(guardGroupLoanAdvanceOp({ uid: null, isOnline: false, inFlight: new Set() }, REPAY).ok).toBe(false);
    const result = guardGroupLoanAdvanceOp({ uid: null, isOnline: false, inFlight: new Set() }, REPAY);
    if (!result.ok) expect(result.status).toBe(401);
  });
});
