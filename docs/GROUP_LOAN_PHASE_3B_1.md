# Group Loan, Phase 3B.1: Trusted Backend Implementation

**Follows:** `GROUP_LOAN_PHASE_3A_1.md`, `GROUP_LOAN_PHASE_3A_2.md`, `GROUP_LOAN_PHASE_3A_3.md`, `GROUP_LOAN_PHASE_3A_4.md`. Implements Approach A (trusted Netlify function) from that investigation, for the three operations confirmed blocked by the Firestore rule-evaluation budget. **Phase 3B.2 (client wiring) and Phase 3B.3 (Supabase dual-write verification) have not started.**

## Architecture implemented

A single Netlify function, `netlify/functions/group-loan-advance-ops.ts`, handles exactly the three blocked operations (`repay_with_advance`, `reverse_repayment`, `correct_repayment`), modeled directly on the two closest existing precedents inspected this session:

- **`netlify/functions/ganesh-draw.ts`** — Bearer-token auth, `getAuth().verifyIdToken()`, an Admin SDK `runTransaction`, idempotency via a deterministic id and `txn.create()` (not `set()`), authorization decided inside the function because the Admin SDK bypasses `firestore.rules` entirely.
- **`netlify/functions/epf-cron.ts`** — the `createServerPush(serverPushPorts(db))` / `trackServerBatch` dual-write pattern.
- **`netlify/functions/fd-interest-recompute.ts`** — the **ports-injected core** structure: a `handle*(event, ports)` function with zero `firebase-admin` imports, and a thin `handler` that binds real Admin SDK calls to those ports. This is why the new function is testable without mocking `firebase-admin` at all.

All financial logic is in a new, SDK-free pure module, **`shared/utils/groupLoanAdvanceOpsCore.ts`**, which calls the *existing, unchanged* write builders — `buildLoanRepayment`, `buildReversal`, `buildLoanRepaymentCorrection`, `groupFundWritePlanToOps`, `journalBalanceOpsWith` — exactly as the client does. No financial calculation was reimplemented anywhere in this phase.

```
netlify/functions/group-loan-advance-ops.ts     (Admin SDK binding + HTTP handler)
        │ ports (verifyIdToken, runTransaction, readCurrent, pushReadModel, …)
        ▼
handleGroupLoanAdvanceOp(event, ports)           (exported, SDK-free, directly testable)
        │
        ▼
shared/utils/groupLoanAdvanceOpsCore.ts
  planGroupLoanAdvanceOp(ctx, docs, request)      → calls buildLoanRepayment / buildReversal / buildLoanRepaymentCorrection
  planToAdminOps(uid, plan, sentinels, …)         → calls groupFundWritePlanToOps + journalBalanceOpsWith, dispatches create/update
```

Why Netlify and not "Firebase Cloud Functions": confirmed again this session, directly from `functions/src/index.ts:23-30` ("Not deployed: Spark cannot enable `cloudfunctions.googleapis.com`") and `docs/EPF.md:182` — unchanged since Phase 3A.4.

## Function request/response contracts

```ts
export type GroupLoanAdvanceOpRequest =
  | { mode: "repay_with_advance"; fundId: string; loanId: string; eventId: string;
      input: LoanRepaymentInput; expectedLoanVersion?: number }
  | { mode: "reverse_repayment"; fundId: string; loanId: string; targetEventId: string;
      date: string; note?: string; expectedLoanVersion?: number }
  | { mode: "correct_repayment"; fundId: string; loanId: string; targetEventId: string;
      date: string; replacement: LoanRepaymentCorrectionInput["replacement"]; expectedLoanVersion?: number };
```
No request carries a `uid` — the caller's identity comes only from the verified Bearer token (see Security model). Success (200): `{ ok: true, alreadyApplied: boolean, primaryEventId: string, fund: <raw doc>, loan: <raw doc> }`. Failure: `{ ok: false, issues: GroupLoanAdvanceOpIssue[] }` at 400/403/404/409, or `{ error: string }` at 401/405/500/503.

## Authentication and authorization

- Bearer Firebase ID token → `ports.verifyIdToken(token)` (real binding: `getAuth().verifyIdToken(token)`). The resulting `uid` is the only identity ever used; the request body is never allowed to carry one. Verified directly by a test: a request with a forged `uid` field in its body still only ever reads/writes `users/{realUid}/...` paths (`group-loan-advance-ops.test.ts`, "derives the uid only from the verified token").
- `isDuressUid(uid)` is checked and refused, matching `epf-cron.ts`/`delete-account.ts`'s defense-in-depth precedent (a real sign-in never produces one; a tampered client could claim one).
- Ownership of the fund/loan (and, for reverse/correct, the target event) is re-derived from documents read **inside the same transaction**, scoped to the verified uid's own path — there is no second gate behind this, same as `ganesh-draw.ts`'s own stated design.
- `GROUP_LOAN_ADVANCE_OPS_ENABLED` must be exactly `"true"` or every request is refused with 503, regardless of auth — this is the Phase 3B.1 production disable switch (see Remaining limitations).

## Transaction and idempotency behaviour

- One `db.runTransaction(...)` per request: reads fund, loan, (for reverse/correct) the target event and its known reversals, then — once the plan is built — the accounts the plan's balance legs touch and their account types (for credit-card detection), then writes everything.
- **Every new `groupFundEvents`/`accountEntries` document is written with `txn.create()`, never `txn.set()`** (`planToAdminOps`'s `toAdminWriteOp` dispatches by path pattern: anything under `/groupFundEvents/` or `/accountEntries/` is always a create; `groupFunds`/`groupFundLoans` updates stay `txn.update()`). Verified by a dedicated test (`planToAdminOps — create vs update dispatch`).
- **Duplicate requests / retry-after-success**: the client-minted `eventId` (or the derived `rev_<id>` / `fix_<id>`) is the idempotency key. A retry's `txn.create()` collides with the already-written document, the whole transaction fails with Firestore's ALREADY_EXISTS, and the handler catches that specific failure and returns **200 with `alreadyApplied: true` and the current committed state** — not an error, and not a second write. Verified end-to-end with a fake store (`a retry after a successful commit returns the current state instead of applying twice`): exactly one event document exists after both calls.
- A transaction failure for any *other* reason surfaces as a 409 with no partial effect (Firestore transactions are all-or-nothing by construction; nothing here adds a second write path that could leave a partial state).
- **Concurrency / stale version**: `expectedLoanVersion`, if the caller sends it, is checked against the freshly-read loan's `version` inside `planGroupLoanAdvanceOp` and refused with `loan_version_stale` (409) before anything is planned — a clear, fast-fail signal, on top of (not instead of) Firestore's own transaction serializability, which still protects every write regardless of whether the caller sends this hint.
- **Reversal and correction safeguards are unchanged**: `buildReversal`/`buildLoanRepaymentCorrection` still refuse a second undo of the same target (`reversedGroupFundEventIds`, fed by the same `knownEvents` the client's `loadReversalContext` already assembles — reproduced here with the same query shape, read inside the transaction), the same "advance already (partly) repaid" guard, and every other invariant documented in `GROUP_LOAN_PHASE_3A_3.md`.

## Builder reuse

Nothing in `shared/utils/groupFundWrites.ts` changed. `groupLoanAdvanceOpsCore.ts` imports and calls `buildLoanRepayment`, `buildReversal`, `buildLoanRepaymentCorrection`, `groupFundWritePlanToOps` and (from `journalBalanceOpsCore.ts`) `journalBalanceOpsWith`/`accountInfoFromData` unmodified. The only genuinely new logic in this phase is:
1. The request → `GroupLoanAdvanceOpDocs` → builder-call dispatch (`planGroupLoanAdvanceOp`).
2. The create-vs-update translation from `MutationOp[]` to Admin SDK calls (`planToAdminOps`), needed only because the Admin SDK bypasses rules and therefore needs an explicit substitute for the "`allow create` only" guarantee rules normally give a client write.

This mirrors the exact reuse style `scripts/lib/subscriptionDailyCore.ts` already established for `journalBalanceOpsWith` with Admin SDK sentinels (`shared/utils/firestoreSentinels.ts`'s `FieldValueSentinels`, "One copy of the accounting logic, two SDKs").

## Supabase dual-write readiness

`pushReadModel` is wired to the same `createServerPush(serverPushPorts(db))` / path-tracking pattern `epf-cron.ts`/`fd-interest-recompute.ts` already use — the handler collects every path its own transaction wrote (`ops.map(op => op.path)`, since `trackServerBatch`'s ref-based Proxy doesn't fit this function's path-string ports abstraction; the paths are the same information either way) and calls it after the commit, best effort, never blocking the response.

**Not yet verified end-to-end.** `serverPushPorts(db)` already returns `null` (and `createServerPush(null)` already no-ops) when `READMODEL_SUPABASE_URL`/`READMODEL_SUPABASE_SERVICE_ROLE_KEY` aren't configured for this call path — the same safe fallback every other server writer relies on — but **no test in this phase exercises the push actually reaching Supabase**, and no parity/shadow verification has been run. Per the brief, this is explicitly **Phase 3B.3's job**, and the endpoint stays disabled (`GROUP_LOAN_ADVANCE_OPS_ENABLED` unset) until that verification completes.

## Test results

| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanAdvanceOpsCore.test.ts netlify/functions/group-loan-advance-ops.test.ts` | **2 files, 22 passed** |
| `npx vitest run scripts/netlifyFunctionsBundled.test.ts shared/utils/groupLoanAccounting.test.ts shared/utils/groupLoanMath.test.ts shared/utils/groupFundModel.rules.contract.test.ts shared/utils/groupFund shared/utils/groupLoan netlify/functions` | **32 files, 395 passed** |
| `npx vitest run cloudflare/functions.test.ts` | **3 passed** (new function classified `NETLIFY_ONLY_FUNCTIONS`) |
| `firebase emulators:exec --only firestore "npx vitest run --config vitest.rules.config.ts firestore/groupFundLoans.rules.test.ts"` | **34 passed, 1 skipped** — identical to before this phase; the client-side rule-budget refusals for these three operations are completely unchanged |
| `npx tsc -p tsconfig.json --noEmit` | **exit 0**, no errors |
| `npx vitest run scripts/smokeWebBackup.test.ts` | **21 passed** (after registering the function in `scripts/smoke-web-backup.js`'s classification list) |
| `npx vitest run` (full repository suite) | **691/691 files, 9,599/9,599 passed, 0 failed** — confirmed clean after both classification-guard fixes above |

**New tests cover every item the brief asked for:**
- Missing/invalid Firebase authentication → 401.
- Cross-user access → structurally impossible (uid comes only from the token; verified by the "derives the uid only from the verified token" test, which forges a `uid` in the request body and confirms it is ignored).
- Invalid loan/fund ownership → 404 (`fund_not_found`).
- Invalid financial inputs → 400 (`advance_required` for a `repay_with_advance` with no advance; `not_an_advance_repayment` for reversing a plain repayment).
- Successful repayment with advance, reversal, and closed-loan correction → covered in `groupLoanAdvanceOpsCore.test.ts` with `reconcileGroupFund`/`reconcileGroupLoan` asserting `[]` (no discrepancy) in every case.
- Duplicate request handling → `alreadyApplied: true`, no second event document.
- Concurrent/stale version → `loan_version_stale`, 409.
- Transaction rollback → a non-ALREADY_EXISTS failure returns 409 with no store mutation (`a transaction that fails for a reason other than already-exists surfaces as a 409`).
- Correct fund/loan/event/account-entry updates together → the successful-repayment test asserts all four land in the same fake transaction.
- Reconciliation using existing utilities → every plan-construction test in `groupLoanAdvanceOpsCore.test.ts` reconciles with `reconcileGroupFund`/`reconcileGroupLoan`, the same functions the client-side test suite already uses.
- The existing client-side DIAGNOSTIC tests (`firestore/groupFundLoans.rules.test.ts`) that assert these three writes are still refused through the ordinary client path are untouched and still pass.

Both mocked-ports tests (no `firebase-admin` import reached) and the Firebase emulator (confirming the *client* path's refusal is unaffected) were used, per the brief; a live Admin SDK-against-emulator integration run (constructing `adminPorts` for real against the emulator) was not additionally performed in this phase — the ports-level fakes already exercise the same decision logic the real Admin SDK binding delegates to unchanged, and the emulator run above independently confirms nothing about the *rules* side regressed.

## Files changed
| File | Change |
|---|---|
| `shared/utils/groupLoanAdvanceOpsCore.ts` | **New.** Pure request-to-plan logic, reusing the existing builders; the `MutationOp` → Admin-SDK create/update dispatcher |
| `shared/utils/groupLoanAdvanceOpsCore.test.ts` | **New.** 9 tests |
| `netlify/functions/group-loan-advance-ops.ts` | **New.** Ports-injected core (`handleGroupLoanAdvanceOp`) + real Admin SDK binding (`handler`) |
| `netlify/functions/group-loan-advance-ops.test.ts` | **New.** 13 tests, fully mocked (no `firebase-admin` import) |
| `scripts/bundle-netlify-fns.js` | Registered the new function (required by the existing `netlifyFunctionsBundled.test.ts` guard — otherwise it would never be bundled even once enabled) |
| `.github/workflows/web-deploy.yml` | Added the same load-check line (`require(...)`) every other bundled function already has — a syntax/import sanity check during CI, not an enablement; the function stays dark via its own env-var gate regardless |
| `cloudflare/functions.ts` | Classified as `NETLIFY_ONLY_FUNCTIONS` (uses Firestore Admin SDK, can't run on Cloudflare Workers) — required by the existing `cloudflare/functions.test.ts` guard |
| `scripts/smoke-web-backup.js` | Added to `NETLIFY_ONLY_POST` — required by `scripts/smokeWebBackup.test.ts`'s classification guard; the smoke check itself only confirms the Cloudflare backup correctly serves its `BACKUP_UNAVAILABLE` placeholder for this name, never invokes the real function |
| `docs/GROUP_LOAN_PHASE_3B_1.md` | **New**, this document |

No change to `shared/utils/groupFundWrites.ts`, `services/groupFunds/groupFundStore.ts`, `firestore.rules`, Supabase, any mobile app caller, or any UI/navigation file.

## Remaining limitations
1. **Not enabled in production, by design.** `GROUP_LOAN_ADVANCE_OPS_ENABLED` is unset everywhere outside the test suite. Phase 3B.3 must complete and verify the Supabase dual-write before this is ever set.
2. **No mobile app caller exists yet** (explicitly out of scope — Phase 3B.2).
3. **The read-model push is wired but unverified against a real Supabase project** in this phase — see "Supabase dual-write readiness" above.
4. **`expectedLoanVersion` is optional and advisory.** A client that doesn't send it still gets full protection from Firestore's own transaction serializability; it just loses the clearer, faster "you're working from stale data" signal. The eventual client (Phase 3B.2) should always send it.
5. **No Firestore rules were touched.** The client-side paths for these three operations remain exactly as refused as before (confirmed by the unchanged emulator test results) — this phase adds a second way to accomplish the same writes, under different, server-enforced trust, without weakening the first.

## Recommendation for Phase 3B.2
Phase 3B.2 (client wiring) should:
- Add a thin request client mirroring `services/ganesh/ganeshDrawClient.ts` exactly: online-only, no offline queue, immediate clear failure when there's no connection — the established precedent for every trusted-backend-only operation in this codebase.
- Send `expectedLoanVersion` on every request (point 4 above).
- Surface `alreadyApplied` distinctly in the UI only if useful for debugging; functionally the client should treat `ok: true` the same whether `alreadyApplied` is `true` or `false`.
- **Do not set `GROUP_LOAN_ADVANCE_OPS_ENABLED` in production** until Phase 3B.3's Supabase verification is explicitly signed off, per the brief's own sequencing.

**Stopping here, as instructed. Not starting Phase 3B.2 or 3B.3. Waiting for review.**
