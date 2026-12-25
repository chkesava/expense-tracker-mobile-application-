import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { groupLoanAdvanceOpsUrl, requestGroupLoanAdvanceOp } from "./groupLoanAdvanceRemote";
import type { GroupLoanAdvanceOpRequest } from "@/shared/utils/groupLoanAdvanceOpsCore";

const getIdToken = vi.fn(async () => "a-token");

vi.mock("@/lib/firebase", () => ({
  getFirebaseAuth: () => ({ currentUser: { getIdToken } }),
}));

vi.mock("@/shared/utils/paymentRequestUrl", () => ({
  getPublicAppOrigin: () => "https://spendly.example",
}));

// Group Loan Phase 6B (docs/GROUP_LOAN_PHASE_6B.md): this module is mode-
// agnostic — it just posts whatever `GroupLoanAdvanceOpRequest` it's given —
// so any surviving mode exercises the transport-layer behavior these tests
// are actually about. `reverse_repayment` replaces the removed
// `repay_with_advance` mode used here before this phase.
const REQUEST: GroupLoanAdvanceOpRequest = {
  mode: "reverse_repayment",
  fundId: "f1",
  loanId: "L1",
  targetEventId: "r1",
  date: "2026-01-25",
  expectedLoanVersion: 1,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("groupLoanAdvanceOpsUrl", () => {
  it("builds the function path from the app origin, trimming a trailing slash", () => {
    expect(groupLoanAdvanceOpsUrl("https://spendly.example/")).toBe("https://spendly.example/.netlify/functions/group-loan-advance-ops");
    expect(groupLoanAdvanceOpsUrl("")).toBe("");
  });
});

describe("requestGroupLoanAdvanceOp", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    getIdToken.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a Bearer token from the existing auth layer and the exact request body", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, alreadyApplied: false, primaryEventId: "r1", fund: { id: "f1" }, loan: { id: "L1" } }));
    await requestGroupLoanAdvanceOp(REQUEST);
    expect(getIdToken).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://spendly.example/.netlify/functions/group-loan-advance-ops");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer a-token");
    expect(JSON.parse(init.body)).toEqual(REQUEST);
  });

  it("surfaces a successful response, including alreadyApplied", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { ok: true, alreadyApplied: true, primaryEventId: "r1", fund: { id: "f1", totals: {} }, loan: { id: "L1", totals: {} } })
    );
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result).toEqual({
      ok: true,
      alreadyApplied: true,
      primaryEventId: "r1",
      fund: { id: "f1", totals: {} },
      loan: { id: "L1", totals: {} },
    });
  });

  it("maps a known validation issue to a clear message, and keeps the raw issues", async () => {
    fetchMock.mockResolvedValue(jsonResponse(409, { ok: false, issues: ["loan_version_stale"] }));
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.issues).toEqual(["loan_version_stale"]);
    expect(result.message).toMatch(/changed elsewhere/i);
  });

  it("falls back to the shared Group Fund issue text for a builder-level issue", async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { ok: false, issues: ["exceeds_held"] }));
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message.length).toBeGreaterThan(0);
    expect(result.message).not.toBe("Something went wrong. Please try again.");
  });

  it("handles the disabled (503) response clearly, without crashing", async () => {
    fetchMock.mockResolvedValue(jsonResponse(503, { error: "This operation is not available yet." }));
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result).toEqual({ ok: false, status: 503, message: "This isn't available yet. Please use the usual way to record this." });
  });

  it("handles an expired/invalid sign-in (401) clearly", async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: "Sign in first." }));
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result).toEqual({ ok: false, status: 401, message: "Sign in again, then try once more." });
  });

  it("refuses locally, with no network call, when there is no signed-in user", async () => {
    getIdToken.mockRejectedValueOnce(new Error("no user"));
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result).toEqual({ ok: false, status: 401, message: "Sign in again, then try once more." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles a network failure (fetch throws) as a clear, typed result, not a thrown error", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network request failed"));
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result).toEqual({
      ok: false,
      status: "network",
      message: "Can't reach the server right now. Check your connection and try again.",
    });
  });

  it("handles a timeout/abort the same way as any other network failure", async () => {
    const abortError = new Error("Aborted");
    abortError.name = "AbortError";
    fetchMock.mockRejectedValue(abortError);
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe("network");
  });

  it("surfaces a generic server error with no issues array as its own message", async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: "Something broke." }));
    const result = await requestGroupLoanAdvanceOp(REQUEST);
    expect(result).toEqual({ ok: false, status: 500, message: "Something broke." });
  });

  it("never retries on its own — exactly one fetch call per request, whatever the outcome", async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: "x" }));
    await requestGroupLoanAdvanceOp(REQUEST);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
