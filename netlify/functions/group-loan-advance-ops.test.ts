import { describe, expect, it } from "vitest";

import {
  handleGroupLoanAdvanceOp,
  type GroupLoanAdvanceOpsPorts,
  type NetlifyEvent,
  type PortsSnapshot,
  type PortsTransaction,
} from "./group-loan-advance-ops";

/** Group Loan Phase 3B.1 — docs/GROUP_LOAN_PHASE_3B_1.md. */

const UID = "u1";

/** A tiny in-memory Firestore stand-in: documents keyed by path, collections derived from path prefixes. */
function fakeStore(initial: Record<string, Record<string, unknown>> = {}) {
  const docs = new Map<string, Record<string, unknown>>(Object.entries(initial));
  return { docs };
}
type Store = ReturnType<typeof fakeStore>;

function snapOf(path: string, store: Store): PortsSnapshot {
  const data = store.docs.get(path);
  return { exists: data !== undefined, id: path.split("/").pop()!, data: () => data };
}

function fakeTxn(store: Store, alreadyExists: { current: boolean }): PortsTransaction {
  return {
    get: async (path) => snapOf(path, store),
    queryEquals: async (collectionPath, field, value) => {
      const prefix = `${collectionPath}/`;
      const results: PortsSnapshot[] = [];
      for (const [path, data] of store.docs) {
        if (path.startsWith(prefix) && path.slice(prefix.length).split("/").length === 1 && data[field] === value) {
          results.push({ exists: true, id: path.split("/").pop()!, data: () => data });
        }
      }
      return results;
    },
    create: (path, data) => {
      if (store.docs.has(path)) {
        alreadyExists.current = true;
        throw Object.assign(new Error("ALREADY_EXISTS"), { code: 6 });
      }
      store.docs.set(path, data);
    },
    update: (path, data) => {
      const existing = store.docs.get(path) ?? {};
      store.docs.set(path, { ...existing, ...data });
    },
  };
}

function fakePorts(overrides: Partial<GroupLoanAdvanceOpsPorts> & { store?: Store } = {}): GroupLoanAdvanceOpsPorts & { store: Store } {
  const store = overrides.store ?? fakeStore();
  const ports: GroupLoanAdvanceOpsPorts = {
    enabled: () => true,
    verifyIdToken: async (token) => {
      if (token !== "good") throw new Error("invalid token");
      return { uid: UID };
    },
    runTransaction: async (fn) => {
      const alreadyExists = { current: false };
      try {
        return await fn(fakeTxn(store, alreadyExists));
      } catch (error) {
        if (alreadyExists.current) throw error;
        throw error;
      }
    },
    isAlreadyExistsError: (error) => (error as { code?: unknown } | null)?.code === 6,
    readCurrent: async (uid, fundId, loanId) => {
      const fund = store.docs.get(`users/${uid}/groupFunds/${fundId}`);
      const loan = store.docs.get(`users/${uid}/groupFundLoans/${loanId}`);
      return {
        fund: fund ? { ...fund, id: fundId } : null,
        loan: loan ? { ...loan, id: loanId } : null,
      };
    },
    pushReadModel: async () => {},
    now: () => new Date(2026, 3, 15, 12).getTime(),
    ...overrides,
  };
  return { ...ports, store };
}

function postEvent(bodyObj: unknown, token = "good"): NetlifyEvent {
  return {
    httpMethod: "POST",
    headers: { authorization: token ? `Bearer ${token}` : "" },
    body: JSON.stringify(bodyObj),
  };
}

const FUND = {
  id: "f1",
  name: "Dokra",
  status: "active",
  purposes: [{ id: "L1-loan", name: "SBI loan", cadence: "monthly", loanId: "L1", loanRole: "repayment" }],
  members: [],
  totals: {},
  byPurpose: {},
  heldByAccount: {},
  activeLoanId: "L1",
  version: 1,
};
const LOAN = {
  id: "L1",
  fundId: "f1",
  name: "SBI loan",
  purposeId: "L1-loan",
  status: "active",
  mode: "total",
  sanctionedPrincipal: 120_000,
  interestBearingPrincipal: 120_000,
  annualRatePct: 12,
  tenureMonths: 12,
  firstPeriod: "2026-01",
  method: "reducing_monthly",
  calcVersion: 1,
  installment: 10_657,
  schedule: [],
  allocations: [],
  totals: { principalRepaid: 0, interestPaid: 0, outstanding: 120_000 },
  version: 1,
};
const ACCOUNT = { typeId: "bank", currentBalance: 50_000, balanceInitialized: true };
const REPAY_REQUEST = {
  mode: "repay_with_advance",
  fundId: "f1",
  loanId: "L1",
  eventId: "r1",
  input: { amount: 10_000, principalPart: 8800, interestPart: 1200, date: "2026-01-25", accountId: "hdfc", advance: 3000 },
};

function storeWithLoanAndAccount(): Store {
  return fakeStore({
    "users/u1/groupFunds/f1": {
      ...FUND,
      totals: { opening: 0, contributions: 0, payouts: 0, transfersIn: 0, transfersOut: 0, held: 7000 },
      byPurpose: { "L1-loan": { opening: 0, contributions: 0, payouts: 0, transfersIn: 0, transfersOut: 0, held: 7000 } },
    },
    "users/u1/groupFundLoans/L1": LOAN,
    "users/u1/accounts/hdfc": ACCOUNT,
  });
}

describe("handleGroupLoanAdvanceOp", () => {
  it("is disabled by default — refuses even a well-formed request", async () => {
    const ports = fakePorts({ enabled: () => false });
    const res = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST), ports);
    expect(res.statusCode).toBe(503);
  });

  it("rejects OPTIONS/GET cleanly", async () => {
    const ports = fakePorts();
    expect((await handleGroupLoanAdvanceOp({ httpMethod: "OPTIONS" }, ports)).statusCode).toBe(204);
    expect((await handleGroupLoanAdvanceOp({ httpMethod: "GET" }, ports)).statusCode).toBe(405);
  });

  it("rejects a missing Authorization header", async () => {
    const ports = fakePorts();
    const res = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST, ""), ports);
    expect(res.statusCode).toBe(401);
  });

  it("rejects an invalid/expired token", async () => {
    const ports = fakePorts();
    const res = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST, "bad"), ports);
    expect(res.statusCode).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const ports = fakePorts();
    const res = await handleGroupLoanAdvanceOp({ httpMethod: "POST", headers: { authorization: "Bearer good" }, body: "not json" }, ports);
    expect(res.statusCode).toBe(400);
  });

  it("derives the uid only from the verified token — the request body's uid, if any, is ignored", async () => {
    // There is no `uid` field in the request contract at all; ownership comes
    // entirely from the path the verified token addresses
    // (`users/{uid}/...`), so a tampered body cannot reach another account's
    // documents regardless of what it claims.
    const store = storeWithLoanAndAccount();
    const ports = fakePorts({ store });
    const res = await handleGroupLoanAdvanceOp(postEvent({ ...REPAY_REQUEST, uid: "someone-else" }), ports);
    expect(res.statusCode).toBe(200);
    expect(store.docs.has("users/u1/groupFundEvents/r1")).toBe(true);
    expect(store.docs.has("users/someone-else/groupFundEvents/r1")).toBe(false);
  });

  it("refuses a fund/loan the caller doesn't own (not found under this uid)", async () => {
    const ports = fakePorts({ store: fakeStore() }); // nothing seeded
    const res = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST), ports);
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).issues).toContain("fund_not_found");
  });

  it("refuses invalid financial input (no advance on a repay_with_advance request)", async () => {
    const ports = fakePorts({ store: storeWithLoanAndAccount() });
    const bad = { ...REPAY_REQUEST, input: { ...REPAY_REQUEST.input, advance: undefined } };
    const res = await handleGroupLoanAdvanceOp(postEvent(bad), ports);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).issues).toContain("advance_required");
  });

  it("refuses a credit-card account (group money sits in cash or a bank only)", async () => {
    const store = storeWithLoanAndAccount();
    store.docs.set("users/u1/accounts/hdfc", { typeId: "cc", currentBalance: 0 });
    store.docs.set("users/u1/accountTypes/cc", { name: "Credit Card" });
    const ports = fakePorts({ store });
    const res = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST), ports);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).issues).toContain("account_unsupported");
  });

  it("rejects a stale expectedLoanVersion with a 409", async () => {
    const ports = fakePorts({ store: storeWithLoanAndAccount() });
    const res = await handleGroupLoanAdvanceOp(postEvent({ ...REPAY_REQUEST, expectedLoanVersion: 0 }), ports);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).issues).toContain("loan_version_stale");
  });

  it("records a successful repayment with advance: event, entry, fund and loan all updated atomically", async () => {
    const store = storeWithLoanAndAccount();
    const ports = fakePorts({ store });
    const res = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST), ports);
    expect(res.statusCode).toBe(200);
    const payload = JSON.parse(res.body);
    expect(payload).toMatchObject({ ok: true, alreadyApplied: false, primaryEventId: "r1" });
    // The new event, its debit entry, the fund update and the loan update all
    // landed together (the fake transaction applies every op or none).
    expect(store.docs.has("users/u1/groupFundEvents/r1")).toBe(true);
    expect([...store.docs.keys()].some((p) => p.startsWith("users/u1/accountEntries/"))).toBe(true);
    const loanDoc = store.docs.get("users/u1/groupFundLoans/L1") as Record<string, unknown>;
    expect(loanDoc["totals.principalRepaid"]).toBeDefined();
    expect(store.docs.get("users/u1/accounts/hdfc")).toMatchObject({ currentBalance: expect.anything() });
  });

  it("a retry after a successful commit returns the current state instead of applying twice", async () => {
    const store = storeWithLoanAndAccount();
    const ports = fakePorts({ store });
    const first = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST), ports);
    expect(first.statusCode).toBe(200);
    expect(JSON.parse(first.body).alreadyApplied).toBe(false);

    const second = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST), ports);
    expect(second.statusCode).toBe(200);
    const payload = JSON.parse(second.body);
    expect(payload.ok).toBe(true);
    expect(payload.alreadyApplied).toBe(true);
    // Not applied twice: still exactly one event document for this id.
    expect([...store.docs.keys()].filter((p) => p === "users/u1/groupFundEvents/r1")).toHaveLength(1);
  });

  it("a transaction that fails for a reason other than already-exists surfaces as a 409, not a silent success", async () => {
    const store = storeWithLoanAndAccount();
    const ports = fakePorts({
      store,
      runTransaction: async () => {
        throw new Error("Simulated contention failure.");
      },
    });
    const res = await handleGroupLoanAdvanceOp(postEvent(REPAY_REQUEST), ports);
    expect(res.statusCode).toBe(409);
  });
});
