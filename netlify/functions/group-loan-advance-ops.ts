/**
 * Group Loan Phase 3B.1 (docs/GROUP_LOAN_PHASE_3B_1.md) — the trusted backend
 * for the Group Loan operations Firestore security rules cannot accept within
 * the emulator's measured 1000-expression rule-evaluation budget
 * (docs/GROUP_LOAN_PHASE_3A_3.md): reversing a historical repayment that
 * carried an organiser advance, and a closed-loan repayment correction.
 *
 * Phase 6A (docs/GROUP_LOAN_PHASE_6A.md) retired the organiser-advance
 * mechanic itself, and Phase 6B (docs/GROUP_LOAN_PHASE_6B.md) removed the
 * `repay_with_advance` request mode this module used to also handle, since
 * nothing could ever again build it a valid write (see
 * `shared/utils/groupLoanAdvanceOpsCore.ts`'s own module comment).
 *
 * Modeled on `ganesh-draw.ts` (auth, transaction, idempotency) and
 * `epf-cron.ts` (the read-model dual-write), and structured like
 * `fd-interest-recompute.ts` (a ports-injected core the real `handler` binds
 * to the Admin SDK, so the core is testable with a plain in-memory fake and
 * never needs `firebase-admin` mocked). Cloud Functions need Blaze, and this
 * project is on Spark (`functions/src/index.ts`) — the trusted writer lives
 * on Netlify, exactly like every other trusted writer in this repo.
 *
 * All the financial logic — the write plan, the increments, the account
 * balance math — is the SAME pure code the client uses
 * (`shared/utils/groupLoanAdvanceOpsCore.ts`, which itself only calls
 * `buildReversal` / `buildLoanRepaymentCorrection` / `groupFundWritePlanToOps`
 * / `journalBalanceOpsWith`). This module is only the trusted *execution*:
 * reading the real documents, deciding ownership, running the Admin SDK
 * transaction, and (eventually) the read-model push.
 *
 * Normal repayments, disbursements, and plain-repayment reversals are NOT
 * handled here and must keep going through the existing client-side path
 * unchanged (`shared/utils/groupFundWrites.ts` via `commitGroupFundWrite`).
 *
 * DISABLED FOR PRODUCTION (Phase 3B.1 scope): `ports.enabled()` refuses every
 * request unless `GROUP_LOAN_ADVANCE_OPS_ENABLED` is exactly `"true"` in the
 * site's environment. It ships with that variable unset, so it is live code
 * with no live access, the same "ships disabled" discipline every other
 * dormant feature in this codebase uses (e.g. `SAVINGS_INTEREST_DAILY_ENABLED`).
 * Phase 3B.3 must complete and verify the Supabase read-model integration
 * before this is ever set to `"true"` anywhere but a test.
 */

import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore, type Firestore } from "firebase-admin/firestore";

import { isDuressUid } from "../../shared/utils/duress";
import { accountInfoFromData } from "../../shared/utils/journalBalanceOpsCore";
import {
  planGroupLoanAdvanceOp,
  planToAdminOps,
  type GroupLoanAdvanceOpDocs,
  type GroupLoanAdvanceOpIssue,
  type GroupLoanAdvanceOpRequest,
} from "../../shared/utils/groupLoanAdvanceOpsCore";
import type { GroupFund, GroupFundEvent } from "../../shared/types/groupFund";
import type { GroupLoan } from "../../shared/types/groupFundLoan";
import type { LoanRepaymentCorrectionInput } from "../../shared/utils/groupFundWrites";
import { createServerPush } from "./_readmodelServerPush";
import { serverPushPorts } from "./readmodel-push";

export type NetlifyEvent = {
  httpMethod?: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
};

export type NetlifyResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(statusCode: number, payload: Record<string, unknown>): NetlifyResult {
  return {
    statusCode,
    headers: { ...CORS, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
}

function header(event: NetlifyEvent, name: string): string {
  const headers = event.headers ?? {};
  const match = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  return match ? String(headers[match] ?? "") : "";
}

// ---------------------------------------------------------------------------
// Ports: the only thing a test ever has to fake. Path-string addressed, not
// `DocumentReference`-typed, so a plain in-memory object can stand in for the
// whole Admin SDK transaction without importing it.
// ---------------------------------------------------------------------------

export type PortsSnapshot = { exists: boolean; id: string; data(): Record<string, unknown> | undefined };

export type PortsTransaction = {
  get(path: string): Promise<PortsSnapshot>;
  /** Equality query, one field, bounded — the only query shape this needs. */
  queryEquals(collectionPath: string, field: string, value: string, max: number): Promise<PortsSnapshot[]>;
  create(path: string, data: Record<string, unknown>): void;
  update(path: string, data: Record<string, unknown>): void;
};

export type GroupLoanAdvanceOpsPorts = {
  enabled(): boolean;
  verifyIdToken(token: string): Promise<{ uid: string }>;
  runTransaction<T>(fn: (txn: PortsTransaction) => Promise<T>): Promise<T>;
  /** True when the transaction failed because a `create()` collided with an existing document. */
  isAlreadyExistsError(error: unknown): boolean;
  /** Outside the transaction, after a commit or an already-applied retry. */
  readCurrent(uid: string, fundId: string, loanId: string): Promise<{ fund: unknown; loan: unknown }>;
  /** Best effort; never throws. No-ops when the read model isn't configured. */
  pushReadModel(uid: string, paths: readonly string[]): Promise<void>;
  now(): number;
};

function issuesStatus(issues: GroupLoanAdvanceOpIssue[]): number {
  if (issues.some((i) => i === "fund_not_found" || i === "loan_not_found" || i === "target_event_not_found")) return 404;
  if (issues.some((i) => i === "fund_mismatch" || i === "target_event_mismatch")) return 403;
  if (issues.some((i) => i === "loan_version_stale")) return 409;
  return 400;
}

function parseRequest(body: unknown): GroupLoanAdvanceOpRequest | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const fundId = typeof b.fundId === "string" ? b.fundId : "";
  const loanId = typeof b.loanId === "string" ? b.loanId : "";
  if (!fundId || !loanId) return null;
  const expectedLoanVersion = typeof b.expectedLoanVersion === "number" ? b.expectedLoanVersion : undefined;

  if (b.mode === "reverse_repayment") {
    const targetEventId = typeof b.targetEventId === "string" ? b.targetEventId : "";
    const date = typeof b.date === "string" ? b.date : "";
    if (!targetEventId || !date) return null;
    return {
      mode: "reverse_repayment",
      fundId,
      loanId,
      targetEventId,
      date,
      note: typeof b.note === "string" ? b.note : undefined,
      expectedLoanVersion,
    };
  }
  if (b.mode === "correct_repayment") {
    const targetEventId = typeof b.targetEventId === "string" ? b.targetEventId : "";
    const date = typeof b.date === "string" ? b.date : "";
    const replacement = b.replacement as LoanRepaymentCorrectionInput["replacement"] | undefined;
    if (!targetEventId || !date || !replacement || typeof replacement !== "object") return null;
    return { mode: "correct_repayment", fundId, loanId, targetEventId, date, replacement, expectedLoanVersion };
  }
  return null;
}

async function readRequestDocs(
  txn: PortsTransaction,
  uid: string,
  request: GroupLoanAdvanceOpRequest
): Promise<{ docs: GroupLoanAdvanceOpDocs; issues: GroupLoanAdvanceOpIssue[] }> {
  const issues: GroupLoanAdvanceOpIssue[] = [];
  const [fundSnap, loanSnap] = await Promise.all([
    txn.get(`users/${uid}/groupFunds/${request.fundId}`),
    txn.get(`users/${uid}/groupFundLoans/${request.loanId}`),
  ]);
  if (!fundSnap.exists) issues.push("fund_not_found");
  if (!loanSnap.exists) issues.push("loan_not_found");

  // Both surviving modes (`reverse_repayment`, `correct_repayment`) always
  // target an existing event.
  let targetEvent: GroupFundEvent | null = null;
  let knownEvents: GroupFundEvent[] = [];
  const targetSnap = await txn.get(`users/${uid}/groupFundEvents/${request.targetEventId}`);
  if (!targetSnap.exists) {
    issues.push("target_event_not_found");
  } else {
    targetEvent = { ...(targetSnap.data() as Omit<GroupFundEvent, "id">), id: targetSnap.id };
    knownEvents = [targetEvent];
    // Earlier reversals of this target — the same shape `loadReversalContext`
    // already reads client-side, so `reversedGroupFundEventIds` /
    // `buildReversal` / `buildLoanRepaymentCorrection` refuse a second undo
    // exactly as they do there.
    const reversals = await txn.queryEquals(`users/${uid}/groupFundEvents`, "reversalOf", request.targetEventId, 5);
    for (const snap of reversals) knownEvents.push({ ...(snap.data() as Omit<GroupFundEvent, "id">), id: snap.id });
  }

  return {
    docs: {
      fund: fundSnap.exists ? ({ ...(fundSnap.data() as Omit<GroupFund, "id">), id: fundSnap.id } as GroupFund) : (null as unknown as GroupFund),
      loan: loanSnap.exists ? ({ ...(loanSnap.data() as Omit<GroupLoan, "id">), id: loanSnap.id } as GroupLoan) : (null as unknown as GroupLoan),
      targetEvent,
      knownEvents,
    },
    issues,
  };
}

async function readAccountInfo(
  txn: PortsTransaction,
  uid: string,
  accountIds: readonly string[]
): Promise<{ info: Map<string, ReturnType<typeof accountInfoFromData>>; unsupported: string[] }> {
  const info = new Map<string, ReturnType<typeof accountInfoFromData>>();
  const unsupported: string[] = [];
  const accountSnaps = await Promise.all(accountIds.map((id) => txn.get(`users/${uid}/accounts/${id}`)));
  const typeIds = new Set<string>();
  for (const snap of accountSnaps) {
    const typeId = snap.exists ? (snap.data()?.typeId as string | undefined) : undefined;
    if (typeId) typeIds.add(typeId);
  }
  const typeSnaps = await Promise.all([...typeIds].map((typeId) => txn.get(`users/${uid}/accountTypes/${typeId}`)));
  const typeNames = new Map<string, string>();
  for (const snap of typeSnaps) {
    if (snap.exists) typeNames.set(snap.id, String(snap.data()?.name ?? ""));
  }
  accountIds.forEach((id, i) => {
    const snap = accountSnaps[i];
    const data = snap.exists ? (snap.data() as Record<string, unknown>) : null;
    const typeId = data?.typeId as string | undefined;
    const account = accountInfoFromData(data, typeId ? typeNames.get(typeId) : undefined);
    info.set(id, account);
    // Group money sits in cash or a bank — the same precondition
    // `commitGroupFundWrite` enforces client-side.
    if (!account.exists || account.isCreditCard) unsupported.push(id);
  });
  return { info, unsupported };
}

/**
 * The ports-injected core. No `firebase-admin` import reaches this function —
 * everything SDK-specific is behind `ports`, so a test can fake the whole
 * transaction in memory (see `group-loan-advance-ops.test.ts`).
 */
export async function handleGroupLoanAdvanceOp(
  event: NetlifyEvent,
  ports: GroupLoanAdvanceOpsPorts
): Promise<NetlifyResult> {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
  if (event.httpMethod !== "POST") return json(405, { error: "Use POST." });

  if (!ports.enabled()) {
    // Phase 3B.1: dark on purpose. See the module comment — Phase 3B.3 must
    // land the verified Supabase dual-write before this can ever be enabled
    // outside a test.
    return json(503, { error: "This operation is not available yet." });
  }

  const authHeader = header(event, "authorization");
  const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return json(401, { error: "Sign in first." });

  let uid: string;
  try {
    ({ uid } = await ports.verifyIdToken(token));
  } catch {
    return json(401, { error: "Sign in first." });
  }
  // Defense in depth, same as epf-cron/delete-account: a real sign-in never
  // produces a duress-suffixed uid, but a tampered client could claim one.
  if (!uid || isDuressUid(uid)) return json(400, { error: "Not available in this mode." });

  let body: unknown;
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return json(400, { error: "Invalid JSON body." });
  }
  const request = parseRequest(body);
  if (!request) return json(400, { error: "Malformed request." });

  const nowMs = ports.now();

  try {
    const outcome = await ports.runTransaction(async (txn) => {
      const { docs, issues } = await readRequestDocs(txn, uid, request);
      if (issues.length > 0) return { ok: false as const, status: issuesStatus(issues), issues };

      const planResult = planGroupLoanAdvanceOp({ uid, nowMs }, docs, request);
      if (!planResult.ok) return { ok: false as const, status: issuesStatus(planResult.issues), issues: planResult.issues };

      const { info, unsupported } = await readAccountInfo(txn, uid, planResult.plan.accountIds);
      if (unsupported.length > 0) {
        return { ok: false as const, status: 400, issues: ["account_unsupported"] as GroupLoanAdvanceOpIssue[] };
      }

      const ops = planToAdminOps(
        uid,
        planResult.plan,
        { increment: (n: number) => FieldValue.increment(n), serverTimestamp: () => FieldValue.serverTimestamp() },
        info
      );
      // Tracked directly from the ops this request itself built, rather than
      // wrapping the transaction (`trackServerBatch`'s Proxy expects
      // Firestore's own `{path}`-ref call shape, not this ports abstraction's
      // plain path strings) — the paths are exactly the same information
      // either way: everything this transaction is about to write.
      for (const op of ops) {
        if (op.kind === "create") txn.create(op.path, op.data);
        else txn.update(op.path, op.data);
      }

      return {
        ok: true as const,
        primaryEventId: planResult.plan.primaryEventId,
        writtenPaths: ops.map((op) => op.path),
      };
    });

    if (!outcome.ok) return json(outcome.status, { ok: false, issues: outcome.issues });

    // SPENDLY-680 pattern: copy what this transaction just wrote to the read
    // model, best effort, after the commit — never blocks or fails the
    // response. `pushReadModel` already no-ops when the read model isn't
    // configured, the same "safe to leave unconfigured" fallback every other
    // server writer relies on.
    await ports.pushReadModel(uid, outcome.writtenPaths);

    const current = await ports.readCurrent(uid, request.fundId, request.loanId);
    return json(200, { ok: true, alreadyApplied: false, primaryEventId: outcome.primaryEventId, ...current });
  } catch (error) {
    if (ports.isAlreadyExistsError(error)) {
      // A retry of a request whose event/correction id already landed. Not a
      // failure: return the current committed state instead of re-applying.
      const current = await ports.readCurrent(uid, request.fundId, request.loanId);
      return json(200, { ok: true, alreadyApplied: true, ...current });
    }
    return json(409, { error: error instanceof Error ? error.message : "Could not record this." });
  }
}

// ---------------------------------------------------------------------------
// Real Admin SDK binding
// ---------------------------------------------------------------------------

function initAdmin() {
  if (getApps().length > 0) return;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT ?? "";
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set on this Netlify site.");
  const creds = JSON.parse(raw) as { project_id?: string; projectId?: string };
  initializeApp({
    credential: cert(creds as Parameters<typeof cert>[0]),
    projectId: creds.project_id ?? creds.projectId,
  });
}

function isAlreadyExistsError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 6 || code === "already-exists";
}

function adminPorts(db: Firestore): GroupLoanAdvanceOpsPorts {
  return {
    enabled: () => process.env.GROUP_LOAN_ADVANCE_OPS_ENABLED === "true",
    verifyIdToken: (token) => getAuth().verifyIdToken(token),
    runTransaction: (fn) =>
      db.runTransaction(async (txn) => {
        const adapter: PortsTransaction = {
          get: async (path) => {
            const snap = await txn.get(db.doc(path));
            return { exists: snap.exists, id: snap.id, data: () => snap.data() };
          },
          queryEquals: async (collectionPath, field, value, max) => {
            const snap = await txn.get(db.collection(collectionPath).where(field, "==", value).limit(max));
            return snap.docs.map((d) => ({ exists: true, id: d.id, data: () => d.data() }));
          },
          create: (path, data) => void txn.create(db.doc(path), data),
          update: (path, data) => void txn.update(db.doc(path), data),
        };
        return fn(adapter);
      }),
    isAlreadyExistsError,
    readCurrent: async (uid, fundId, loanId) => {
      const [fundSnap, loanSnap] = await Promise.all([
        db.doc(`users/${uid}/groupFunds/${fundId}`).get(),
        db.doc(`users/${uid}/groupFundLoans/${loanId}`).get(),
      ]);
      // `.data()` never carries the document id; every caller of
      // `loadGroupFund`/`loadGroupFundLoan` adds it back the same way
      // (`services/groupFunds/groupFundStore.ts`) — matched here so the
      // response is a drop-in `GroupFund`/`GroupLoan`, not a near-miss.
      return {
        fund: fundSnap.exists ? { ...fundSnap.data(), id: fundSnap.id } : null,
        loan: loanSnap.exists ? { ...loanSnap.data(), id: loanSnap.id } : null,
      };
    },
    pushReadModel: async (uid, paths) => {
      const serverPush = createServerPush(serverPushPorts(db));
      serverPush.note(uid, paths);
      await serverPush.flush();
    },
    now: () => Date.now(),
  };
}

export async function handler(event: NetlifyEvent): Promise<NetlifyResult> {
  try {
    initAdmin();
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : "Admin SDK failed to start." });
  }
  return handleGroupLoanAdvanceOp(event, adminPorts(getFirestore()));
}
