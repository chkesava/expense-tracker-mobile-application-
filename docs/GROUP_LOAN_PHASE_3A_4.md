# Group Loan, Phase 3A.4: Trusted Backend Architecture Investigation

**Follows:** `GROUP_LOAN_PHASE_2_2.md`, `GROUP_LOAN_PHASE_3A_1.md`, `GROUP_LOAN_PHASE_3A_2.md`, `GROUP_LOAN_PHASE_3A_3.md`. **Investigation and architecture proposal only — no application code, Firestore rules, Cloud Functions, Supabase, or UI were changed. Phase 3B has not started.**

## 1. Current architecture findings (verified against source, this session)

### The three blocked operations, as they exist today
- `buildLoanRepayment` (`shared/utils/groupFundWrites.ts:1463`, input type at `:1411`) — a repayment with `input.advance` set writes one `payout` event carrying `advanceAmount`.
- `buildReversal` (`:1052`, input at `:972`) — when its target is a payout with `advanceAmount`, the derived reversal copies it and the loan write undoes `totals.advanced` alongside principal/interest.
- `buildLoanRepaymentCorrection` (`:1670`, input at `:1650`) — a reversal of the original repayment plus a brand-new replacement payout, one combined plan.

All three are pure TypeScript — they return a `GroupFundWritePlan`/`GroupFundLoanWrite` pair, never touch Firestore themselves. `commitGroupFundWrite` (`services/groupFunds/groupFundStore.ts:163`) turns the plan into `MutationOp[]` (`groupFundWritePlanToOps`) plus balance ops (`journalBalanceOps`), then calls `commitMutations`. **This code path is unaffected by whichever operations end up server-side** — the pure builders can be reused as-is to construct the equivalent change, just executed by a different caller.

### Firestore rules (verified against the current file, post-3A.3)
- `match /groupFundLoans/{loanId}` (`firestore.rules:1861`): `allow create: if isOwner(uid) && groupFundLoanCreate(loanId); allow update: if isOwner(uid) && groupFundLoanUpdate(loanId);`.
- `match /groupFundEvents/{eventId}` (`:1854`) and `match /groupFunds/{id}` (`:1847`) are the other two documents a repayment-with-advance or a correction writes in the same batch.
- The three operations fail today because the **combined** per-transaction cost of validating all of these documents together exceeds the Firestore emulator's 1000-expression rule-evaluation ceiling — confirmed empirically in `GROUP_LOAN_PHASE_3A_3.md` through five independently-tried, measured optimizations, none of which closed the gap. This is not a guess repeated from an older report: the current `firestore/groupFundLoans.rules.test.ts` DIAGNOSTIC tests (`assertFails` on exactly these writes) still pass today, i.e. the writes are still refused, confirmed by re-running them during this investigation.

### Existing Cloud Functions — the single most important finding of this phase
- `functions/src/index.ts:23-30` states explicitly, in code: *"Firebase Cloud Functions copy of the summary writer. **Not deployed: Spark cannot enable `cloudfunctions.googleapis.com`.**"*
- This is not specific to Ganesh Seva — it is a project-wide billing-plan fact. `docs/EPF.md:182`, `docs/HYBRID_READ_MODEL_AUDIT_AND_PLAN_2026-10-11.md:24,49`, `docs/KAN-125-token-laddu.md:102`, and `docs/ganesh-seva-rbac/KAN-36-*.md:64,81` ("Do not enable Blaze") all independently confirm the same thing: **Firebase Cloud Functions are not an option on this project without an explicit, currently-refused billing-plan change.**
- The project's actual, already-shipped equivalent of "a trusted backend operation using the Admin SDK" is a **Netlify serverless function**, authenticated by verifying a Firebase ID token server-side with `firebase-admin`, which then writes through the Admin SDK (bypassing Firestore rules entirely, by design). Three real, deployed examples, inspected in full this session:
  - `netlify/functions/ganesh-draw.ts` — a **user-initiated** (not cron), **financially-meaningful** (crowns a winner), **transactional**, **idempotent**, **server-authorized** write. This is the closest existing analogue to what Group Loans need, and is used as the template below.
  - `netlify/functions/epf-cron.ts` / `netlify/functions/fd-interest-recompute.ts` — scheduled, not user-initiated, but demonstrate the **mandatory read-model dual-write pattern** (`trackServerBatch`, `createServerPush(serverPushPorts(db))`, `.flush()` after commit) that any server writer in this codebase must follow.
  - `netlify/functions/delete-account.ts` — a large (450-line), destructive, user-initiated, server-authorized operation; a precedent for a bigger, multi-step trusted function.
- **Conclusion:** "Approach A — Trusted Firebase backend" in this codebase concretely means *a Netlify function using the Firebase Admin SDK*, not a Firebase Cloud Function. The investigation below evaluates it as such; the ticket's own language ("Firebase Cloud Functions", "callable versus HTTP-triggered") is reinterpreted accordingly, since literal Cloud Functions are not deployable here.

### Offline write and retry architecture (verified, `lib/commitMutations.ts`)
- Every client write is queued through `commitMutations`, which (a) persists to an AsyncStorage/IndexedDB journal only when the platform's own Firestore SDK write queue isn't already durable (native builds since SPENDLY-638/639 skip the extra journal), and (b) always commits through `commitWrite`/the Firestore SDK's own offline-durable write queue.
- `/groupFundEvents/` is in the hard-coded `CREATE_ONLY_SEGMENTS` list (`lib/commitMutations.ts:88-96`): a replayed batch against an already-landed create is rejected by Firestore's own `allow create` (never `update`) rule, not silently reapplied — this is the existing idempotency mechanism for events, and it is what a server-side equivalent must reproduce.
- After every commit, `notifyReadModelWrites`/`notifyClientWrites` (`:191-193`) push the written paths to the Supabase read model from the client's own device. **A server-side Admin SDK write does not go through `commitMutations` and will not trigger this** — a trusted-backend function must independently dual-write to Supabase, exactly as `epf-cron.ts`/`fd-interest-recompute.ts` already do.
- **There is no offline-queueing precedent for a trusted-backend-only operation anywhere in this codebase.** `services/ganesh/ganeshDrawClient.ts` is the closest analogue and is explicitly online-only: `if (!url) throw new Error("Cannot reach the server. The draw needs a connection.")` — no retry, no queue, immediate user-facing failure. This is a deliberate precedent, not an oversight (see its own comment: "a draw is an explicit act someone is standing in front of a crowd to perform, so a silent failure is the worst possible outcome").

### Authentication and authorization (verified, `ganesh-draw.ts`)
- The client sends a Firebase ID token as a Bearer header; the function verifies it with `getAuth().verifyIdToken(token)` (Admin SDK), getting a trusted `uid`.
- Authorization is then decided **inside the function**, by reading the relevant Firestore document(s) directly via Admin SDK (which bypasses rules) — the function's own code is the only gate; there is deliberately no second one behind it (its own comment: *"Authorization is decided here... because the Admin SDK bypasses Firestore rules entirely — there is no second gate behind this one."*). For Group Loans, this means the function must independently re-derive and re-check every invariant `firestore.rules` currently enforces for these documents — it cannot assume anything the client sends is correct.

### Idempotency, concurrency and reversal consistency (verified, `ganesh-draw.ts`)
- `db.runTransaction(...)` wraps every read-then-decide-then-write in one atomic unit.
- Idempotency/duplicate-protection comes from a **deterministic document id plus `txn.create()`** (not `set`): `tokenDrawResults/{sessionId}__{sequence}` — a retried request for the same logical operation collides on `create` and the transaction fails cleanly rather than double-applying. This is exactly the pattern Group Loan events already use client-side (`ctx.eventId` minted once, reused on retry, `allow create` only) and translates directly to a server transaction.
- Optimistic concurrency uses the loan's own `version` field, read inside the transaction and written back incremented — the same discipline the current rules already enforce (`d.version == r.version + 1`), just checked in TypeScript instead of CEL.

## 2. Root cause of the Firestore rule-budget failures (restated, verified unchanged)

Unchanged from `GROUP_LOAN_PHASE_3A_3.md`: the three blocked operations each write **two or more documents in one Firestore transaction** (fund + event + loan, or fund + 2 events + 2 entries + loan for a correction), and the **combined, per-transaction CEL expression count** for validating all of them together exceeds 1000, even after multiple real optimizations. This was re-confirmed this session by re-running the existing DIAGNOSTIC `assertFails` tests in `firestore/groupFundLoans.rules.test.ts` — they still fail (are still refused) today, with no code change in between. The failure is structural to how many conditionally-evaluated branches a multi-document, security-rule-validated transaction can carry, not a bug in any one check.

## 3. Approach A — Trusted backend (Netlify function + Admin SDK)

### Design
A single Netlify function (e.g. `netlify/functions/group-loan-advance-ops.ts`) handling exactly the three blocked operations, selected by a `mode` field in the request body (`"repay_with_advance" | "reverse" | "correct"`). Modeled directly on `ganesh-draw.ts`:

1. **Auth:** Bearer Firebase ID token, verified with `getAuth().verifyIdToken()`. The resulting `uid` is the only identity the function trusts.
2. **Ownership/authorization:** the function reads `users/{uid}/groupFunds/{fundId}` and `users/{uid}/groupFundLoans/{loanId}` directly via Admin SDK and re-derives every invariant the client-side builders already compute (reusing the **same pure builders** — `buildLoanRepayment`, `buildReversal`, `buildLoanRepaymentCorrection` — since they are plain TypeScript with no Firebase imports, exactly the "pure logic in `shared/utils`" convention `docs/AGENT_WORKFLOW.md` already requires). The function never trusts a client-sent total, split, or delta — it recomputes the whole `GroupFundWritePlan` server-side from what it just read, the same way the client does, then executes that plan.
3. **Transaction:** `db.runTransaction(...)`, reading the fund, the loan, and (for a reversal/correction) the target event, then writing the fund update, event(s), account entry (if any), and loan update as one atomic set of `txn.set`/`txn.update`/`txn.create` calls — translated from the same `MutationOp[]` the pure builders already produce (`groupFundWritePlanToOps`), so **no new op-translation code is needed**, only a thin adapter from `MutationOp` to Admin SDK transaction calls.
4. **Idempotency:** the client still mints `ctx.eventId` once per submit (unchanged); the function uses `txn.create()` for the new event document(s), so a retried request with the same minted id is rejected as an existing document, exactly like today's client path and `ganesh-draw.ts`'s result document.
5. **Concurrency:** the loan's `version` is read inside the transaction and compared against what the client last saw (sent in the request body) **only as a fast-fail hint** — the authoritative check is still "does `version == r.version + 1` after reading inside the transaction," computed server-side, not trusted from the client.
6. **Read-model dual-write:** `createServerPush(serverPushPorts(db))` + `trackServerBatch`, flushed after the transaction commits — the exact `epf-cron.ts`/`fd-interest-recompute.ts` pattern. Without this, these three write kinds would silently stop reaching Supabase, breaking the project's mandatory dual-write rule.
7. **Response:** success returns the updated loan/fund summary fields the client needs to update its optimistic UI; failure returns a 4xx/409 with a message, mirrored by a typed client-side error (same shape as `DrawResponse`'s `refusal` field).

### Evaluated sub-questions
- **Callable vs HTTP-triggered:** moot — Cloud Functions callables don't exist here either; this is an HTTP-triggered Netlify function either way, following every other trusted writer in the repo.
- **Error handling/recovery:** mirrors `ganesh-draw.ts` — a thrown error inside the transaction aborts it cleanly (nothing partially applied, by Firestore transaction semantics); the HTTP layer maps it to a 409 with a message; the client surfaces it immediately (no retry loop, matching the no-silent-failure precedent).
- **Deployment/operational cost:** Netlify functions are already deployed and billed for this project (the existing functions list is long); adding one more is net-zero new infrastructure. The *generation* of the function bundle follows `scripts/bundle-netlify-fns.js`'s existing CJS-bundling convention (`ganesh-draw.ts`'s own comment references it) — this is a solved, repeatable problem, not new tooling.

## 4. Approach B — Recoverable pending operation

### Design
Modeled on the one genuine two-stage precedent already in this codebase: `shared/types/splitShareClaim.ts` / `shared/utils/splitClaims.ts` — a cheap, narrowly-validated "intent" document, applied for real by a separate, authorized step.

1. A client wanting to repay-with-advance (or reverse one, or correct a closed loan) writes a **single**, small `groupFundLoanPendingOps/{opId}` document: `{ kind, loanId, fundId, requestedBy, requestedAt, payload: <the exact LoanRepaymentInput/ReversalInput/CorrectionInput>, status: "pending" }`. This is one document, one event-free write — comfortably under the rule budget, since it carries no cross-document validation at all (its own rules would only check shape/ownership, not the loan's actual state).
2. A separate, trusted step (either a Netlify function the client calls right after queuing the pending doc, or a scheduled reconciler) reads the pending doc, builds the real `GroupFundWritePlan` from current Firestore state (same pure builders), and applies it — needing the **same trusted execution** Approach A already provides, just arriving at it via an extra intermediate document instead of directly.
3. **State transitions:** `pending → applied | failed`, the applied/failed doc kept briefly for the client to poll or subscribe to, then purged (same `_spendlyFilesPurge.ts`/`_readmodelPurge.ts`-style scheduled cleanup already used elsewhere).
4. **Recovery after termination:** if the client dies after writing the pending doc but before the apply step runs, the pending doc simply sits there; a scheduled reconciler (GitHub Actions cron, matching every other server job in this codebase, per `docs/EPF.md:182`'s "Spark has no scheduled functions, so [cron jobs are] GitHub Actions → Netlify") picks it up later and applies it — true recoverability, at the cost of latency (minutes, not milliseconds).
5. **Duplicate submissions:** the pending doc's id must be the same client-minted `ctx.eventId` the final event would use, so a duplicate pending-write is itself idempotent (`allow create` only, same discipline).
6. **Partial failure:** the only failure mode is "pending doc exists, apply step hasn't run or threw" — reconciliation is a scheduled sweep for pending docs older than N minutes, never a 2-of-2 partial-commit state, since the actual financial write is still one atomic transaction when it finally runs (inside the trusted step, same as Approach A).
7. **User-visible pending status:** the UI shows "repayment recorded, applying advance…" until the pending doc flips to `applied`, then refreshes — a small, new UI state this phase does not design further (out of scope: "Do not implement UI").
8. **Security rules:** the pending document's own rules are simple and cheap (owner-only create/read, shape-only validation, no cross-document checks) — genuinely low-risk to add. The *actual* financial write still needs the trusted step, so Approach B does not avoid building a trusted backend; it only adds a client-visible staging document in front of one.

### Whether it preserves financial consistency
Yes, but only because the actual balance-moving write still happens inside one atomic, trusted transaction identical to Approach A's — Approach B's own contribution is purely the **recoverability and user-visible staging** of the *request*, not a different way of achieving atomicity for the *money*. It is strictly more machinery for the same financial guarantee Approach A already provides on its own.

## 5. Detailed comparison

| Criterion | Approach A — Trusted backend | Approach B — Pending operation |
|---|---|---|
| Financial atomicity | One Admin SDK transaction, immediate | Same, but two independent client-visible stages (write intent, then apply) — atomicity of the money is identical; atomicity of the *user-visible outcome* is now two steps |
| Security | Function re-derives and re-checks every invariant; no client input trusted; same authorization-inside-the-function model already proven in `ganesh-draw.ts` | Identical security model for the *apply* step — plus a second, simpler rule surface for the pending document (low additional risk, but not zero) |
| Offline support | None — same as every existing trusted-backend precedent (`ganeshDrawClient.ts`): blocked immediately with a clear message when offline | Partial: the pending doc itself *can* be queued offline (it's an ordinary Firestore create through the existing outbox); but it then sits unapplied until connectivity returns and the apply step runs — the user sees "pending" for an unbounded time while offline, not a clean immediate refusal |
| Retry safety | `txn.create()` on a deterministic id, exactly like the existing event create-only discipline | Same, plus the pending doc's own create is *also* idempotent by the same discipline — one more place retries must be reasoned about, not fewer |
| Complexity | One new function, reusing the existing pure builders and op-translation code untouched | Two new pieces: the pending-document schema/rules, **and** the same trusted apply step Approach A needs — strictly more surface for the same outcome |
| Recovery | N/A — a failed request simply fails; the client retries like any other network call | Real, novel value: a client that dies mid-flight has a durable record of intent a *later* process can still complete — Approach A has no equivalent today (a failed Netlify call leaves nothing behind) |
| Operational cost | One more Netlify function; no new scheduled job | One more Netlify function **plus** a scheduled reconciler (GitHub Actions, per the existing cron convention) to sweep stale pending docs |
| Maintainability | Mirrors an existing, well-understood, already-reviewed pattern (`ganesh-draw.ts`) closely; one code path to reason about | Two code paths (write-intent, apply-intent) plus a state machine and a purge job to maintain; more moving parts for the same financial guarantee |

## 6. Recommended solution and justification

**Recommend Approach A** (a Netlify function using the Admin SDK), for these three operations only, with the pure write builders reused unchanged.

Justification:
- The three blocked operations are all **explicit, in-the-moment user actions** (an organiser recording a repayment with an advance, undoing one, or correcting a closed loan) — not background/batch work. They match `ganesh-draw.ts`'s own precedent almost exactly: a deliberate act, where "cannot reach the server right now, try again" is an honest and acceptable answer, the same honest answer the app already gives for the Token Laddu draw.
- Approach B's one genuine advantage — surviving a dead client — doesn't matter here: these operations are not long-running or likely to be interrupted mid-flight (they are single, fast HTTP calls, not multi-minute batch jobs), and a failed call can simply be retried by the user, the same as any other network error anywhere else in the app.
- Approach B adds a second rule surface (the pending document), a state machine, and a scheduled reconciler — real, ongoing maintenance cost — to buy recoverability that this specific problem does not need.
- Approach A requires zero new Firestore rules changes for these operations (the write bypasses rules entirely via the Admin SDK) and zero new scheduled jobs. It is the **smaller, more auditable** change, and it is already a proven pattern in this exact codebase.

## 7. Proposed request/response contracts

```ts
// shared/utils/groupLoanAdvanceRemote.ts (new, pure — mirrors ganeshDrawRemote.ts)

export type GroupLoanAdvanceOpMode = "repay_with_advance" | "reverse_repayment" | "correct_repayment";

export type GroupLoanAdvanceOpRequest =
  | { mode: "repay_with_advance"; fundId: string; loanId: string; eventId: string; input: LoanRepaymentInput }
  | { mode: "reverse_repayment"; fundId: string; loanId: string; reversalEventId: string; targetEventId: string; date: string; note?: string }
  | { mode: "correct_repayment"; fundId: string; loanId: string; correctionEventId: string; targetEventId: string; input: LoanRepaymentCorrectionInput };

export type GroupLoanAdvanceOpResponse =
  | { ok: true; fund: Pick<GroupFund, "totals" | "byPurpose" | "heldByAccount" | "version">;
      loan: Pick<GroupLoan, "totals" | "version"> }
  | { ok: false; issues: GroupFundIssue[] };
```
- Request bodies carry only *inputs*, never totals or deltas — the function recomputes everything from what it reads, the same contract the pure builders already enforce for the client path.
- `eventId`/`reversalEventId`/`correctionEventId` are still client-minted (as today), so retries are naturally idempotent.
- The response's `fund`/`loan` slices are enough for the client to update its optimistic local state without a second read.

## 8. Security model
- Bearer Firebase ID token, verified server-side (`getAuth().verifyIdToken`) — the only trusted identity.
- The function reads `users/{uid}/groupFunds/{fundId}` and `users/{uid}/groupFundLoans/{loanId}` **using the caller's own `uid`** (never a client-supplied uid), so cross-account access is structurally impossible regardless of what the request body claims.
- Every financial input (split, advance amount, dates) is validated by the **same pure validators** the client already uses (`validateGroupLoanRepayment`, `checkMoneyInput`, etc.) — not reimplemented, not relaxed.
- The function never trusts a client-sent `fund`/`loan` object for computing deltas — it always re-reads inside the transaction (R4.3a's own rule, applied to a server writer this time).
- Firestore rules for `groupFundLoans`/`groupFundEvents`/`groupFunds` are **not weakened or bypassed for client writes** — the client still cannot write an `advanceAmount`-carrying payout or a correction directly; only this one function's Admin SDK credential can, and only after its own re-derivation and checks pass.

## 9. Transaction and idempotency design
- One `db.runTransaction(...)` per request, reading fund + loan (+ target event, for reverse/correct) first, then writing the fund update, event(s), account entry (payout only), and loan update together — the exact same document set the current client batch would have written, just executed with elevated privilege.
- `txn.create()` for every new event document (never `set`), keyed by the client-minted id — a retried request is a no-op create-conflict, caught and translated to "already applied, here's the current state" rather than a 409 the client would misread as a real failure.
- The loan's `version` is read and incremented inside the transaction; a stale client (one that read the loan before someone else's concurrent write landed) gets a clean, server-detected version conflict, the same guarantee `d.version == r.version + 1` gives today.

## 10. Offline and retry behaviour
- **No offline queueing for these three operations**, matching the `ganeshDrawClient.ts` precedent exactly: the client checks connectivity before calling, and fails immediately with a clear message ("This needs a connection — try again once you're online") if there is none.
- A request that times out mid-flight (connectivity drops *during* the call) is safe to retry: the transaction either fully committed (retrying hits the `txn.create()` conflict and the client is told the true current state) or never ran at all (retrying applies cleanly) — there is no partial state Firestore transactions can leave behind.
- Normal repayments and disbursements are explicitly **not** touched by this phase or by this architecture change — they keep working fully offline through the existing client path, unaffected.

## 11. Testing strategy
- **Unit tests (pure, no emulator):** the request/response contract types and any new server-side orchestration logic that isn't already covered by the existing builder tests (`groupLoanAccounting.test.ts`, `groupLoanMath.test.ts`) — the financial logic itself needs no new tests, since the same pure builders are reused unchanged.
- **Function tests:** following the existing `*.test.ts` pattern next to Netlify functions (e.g. `fd-interest-recompute.test.ts`), with a mocked `firebase-admin` Firestore (the established pattern in this repo for testing server writers without a live project).
- **Emulator rules tests:** `firestore/groupFundLoans.rules.test.ts` keeps its existing DIAGNOSTIC `assertFails` tests for the client path **unchanged** (client-side write of these three operations must stay refused — that is the whole point; the trusted function is the only path that can do it).
- **Integration/manual verification before enabling:** reproduce each of the three operations end-to-end against the Firebase emulator with a mocked Admin SDK pointed at it (the emulator accepts Admin SDK connections the same as it does client SDK ones), confirming the resulting documents and totals match what the equivalent client-side plan would have produced, using the existing `reconcileGroupFund`/`reconcileGroupLoan` checks as the pass/fail bar.
- **No production Group Fund user should see any behavior change** until this ships: normal repayments/disbursements are untouched, and the three blocked operations stay blocked (client-side) until the new function is deployed and the client is updated to call it — there is no window where a half-migrated state is reachable.

## 12. Deployment considerations
- New Netlify function, bundled via the existing `scripts/bundle-netlify-fns.js` pipeline (same as `ganesh-draw`).
- Needs the same `FIREBASE_SERVICE_ACCOUNT` environment variable every existing Admin-SDK Netlify function already uses — no new secret.
- No Firestore rules deploy is strictly required to *add* this function (the Admin SDK bypasses rules), **but** the client's own request/response types and the "is this operation available" UI gating are a client release, which does follow the normal app-release process.
- No index changes anticipated (the function reads by known document path, not a query).

## 13. Migration impact
- **No data migration needed.** The function operates on the exact same document shapes the client-side builders already produce; nothing about `GroupFundLoan`/`GroupFundEvent`'s stored shape changes.
- **Existing write builders are reused unchanged** — this is a load-bearing design choice, not an incidental convenience: it means the server and client can never silently diverge on what a "correct" repayment-with-advance looks like, because they call the identical pure function.
- **Old clients:** since the client-side rules for these three operations stay exactly as refused as they are today, an old client that doesn't yet know about the new function simply continues to see them blocked — no risk of an old client writing an unsupported shape, because it never could write one in the first place (that's the whole reason this phase exists).
- **Testing without affecting existing users:** ship the function first (dark — nothing calls it yet), verify it end-to-end against the emulator and, cautiously, against a disposable test account on the shared project (no staging environment exists, per `docs/AGENT_WORKFLOW.md` section 7 — "one Firebase project serves both dev and prod, no staging" — so this step needs the same care any production-adjacent test does), then ship the client change that starts calling it, behind the existing per-feature enablement pattern this codebase already uses elsewhere (e.g. `SAVINGS_INTEREST_DAILY_ENABLED`-style flags).

## 14. Implementation phases and dependencies
1. **Phase 3B.1 (proposed):** build the Netlify function and its request/response contract, reusing the pure builders unchanged; function-level tests with a mocked Admin SDK; no client changes yet (function is dark).
2. **Phase 3B.2 (proposed):** wire the client to call the function for these three operations only, with the explicit online-only gating and error surfacing (`ganeshDrawClient.ts` pattern); UI for the three affected actions.
3. **Phase 3B.3 (proposed):** Supabase read-model wiring for these specific writes (`trackServerBatch`/`createServerPush`), plus the parity/shadow verification this project's dual-write rule requires before anything reads from Supabase for these fields.
4. Each phase should get its own explicit approval before starting, per this epic's established story-by-story discipline.

## 15. Risks and unresolved decisions
1. **Approval needed on scope:** this document assumes Approach A for exactly the three blocked operations, leaving disbursement and plain repayments on the existing client path permanently (not just until a rules fix is found) — confirm this is the intended end state, not a stopgap.
2. **No staging environment:** per `docs/AGENT_WORKFLOW.md`, this one Firebase project serves dev and prod. Testing the function against anything beyond the emulator needs explicit care and the user's sign-off on what "a disposable test account" means in practice here.
3. **Response contract stability:** the proposed `fund`/`loan` response slices need confirming against whatever the eventual UI actually needs to update optimistically, once that UI is designed (explicitly out of scope here).
4. **Monitoring:** this function becomes the sole way these three operations can ever succeed — if it has an outage, those three specific user actions are unavailable with no fallback (by design, matching the Token Laddu draw precedent) — worth deciding up front whether that's acceptable for a financial feature the way it already is for a one-time ceremonial draw.
5. **The pure builders' current signatures assume a loaded `GroupFund`/`GroupLoan` object** (not a path) — the function adapter needs to construct these from Admin SDK document snapshots in the same shape `groupFundDocs.ts`'s client-side parsers already produce; this is mechanical but not yet written, and should be scoped into Phase 3B.1 rather than assumed free.

**Stopping here, as instructed. Not starting Phase 3B. Waiting for review and an explicit decision on Approach A versus Approach B (recommendation: A) before any implementation begins.**
