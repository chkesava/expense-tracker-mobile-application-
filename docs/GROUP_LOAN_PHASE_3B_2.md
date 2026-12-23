# Group Loan, Phase 3B.2: Client Integration

**Follows:** `GROUP_LOAN_PHASE_3B_1.md`, `GROUP_LOAN_PHASE_3A_4.md`. Wires a client to the trusted backend built in 3B.1. **Phase 3B.3 has not started**; the endpoint stays disabled in production.

## Important finding, stated up front

Section 4 of this phase's brief asks to "connect the remote client to the existing UI/action flows" for repayment-with-advance, its reversal, and closed-loan correction. **Inspecting `hooks/useGroupFundActions.ts` (every Group Fund write action in the app) confirms no such flow exists for any Group Loan repayment — with or without an advance.** `buildLoanRepayment`, `buildLoanRepaymentCorrection`, `buildLoanDisbursement` and `buildCreateGroupLoan` are called from nowhere in `hooks/` or `components/`; only the generic `addContribution`/`recordPayout`/`reverse`/etc. actions exist, and those build plain `contribution`/`payout`/`reversal` events, not loan-specific ones. This matches every prior phase's own notes (3A: "no UI, no navigation") and this session's own search before writing any code.

So there was no pre-existing integration point to "connect" — this phase **creates** the integration point: a dedicated hook (`useGroupLoanAdvanceActions`) with the same shape and conventions as `useGroupFundActions`, ready for a future screen to call. **No screen, form, button or navigation route was added** — consistent with every prior phase's UI boundary and with the fact that this brief's own test list (request construction, auth, offline, duplicate-submission, `alreadyApplied`, validation/server errors, network failure, data refresh) is entirely about the hook/service layer, not rendering.

## Implementation details

### `services/groupFunds/groupLoanAdvanceRemote.ts` (new)
The HTTP client, modeled on `services/ganesh/ganeshDrawClient.ts`:
- `groupLoanAdvanceOpsUrl(origin)` — same `getPublicAppOrigin()` + path-join pattern as `ganeshDrawFunctionUrl`.
- `requestGroupLoanAdvanceOp(request: GroupLoanAdvanceOpRequest)` — the request type is imported directly from `shared/utils/groupLoanAdvanceOpsCore.ts` (Phase 3B.1's own pure contract), so the client can never drift from what the server actually accepts.
- Gets the Bearer token the same way (`await import("@/lib/firebase"); getFirebaseAuth()?.currentUser?.getIdToken()`).
- Uses `lib/fetchWithTimeout.ts` — "every outbound HTTP call in the app goes through here" (its own module comment) — rather than a bare `fetch`, giving this call a hard timeout and abort-safety for free; `ganeshDrawClient.ts` predates that convention and was not changed.
- **Never throws.** Every outcome — no sign-in, no network, a timeout, an abort, a 401/403/404/409/500/503, or a genuine success — comes back as one typed `GroupLoanAdvanceOpResponse`.
- Maps the server's `issues` array to a user-facing sentence: operation-specific codes (`fund_not_found`, `loan_version_stale`, …) get their own text; anything that's actually an existing `GroupFundIssue` (e.g. `exceeds_held`, surfaced when the underlying builder itself refuses) falls back to the existing `groupFundIssueMessage()` — no duplicate message dictionary for cases `groupFundMessages.ts` already covers.
- 503 (disabled) and 401 are given their own clear, specific messages rather than falling through to a generic one.

### `shared/utils/groupLoanAdvanceGuard.ts` (new)
Pulled out of the hook so the three guard conditions the brief explicitly asks to test — no sign-in, offline, duplicate submission — are unit-testable without a React rendering harness, which this project doesn't have for hooks (`hooks/` has no existing `*.test.ts` files at all; every other hook here relies on manual QA, per `docs/AGENT_WORKFLOW.md`'s existing conventions). `guardGroupLoanAdvanceOp(state, request)` checks, in order: signed in → online → not already in flight (that order so the message shown is always the most fundamental problem, not a confusing "already submitting" when the user isn't even signed in).

### `hooks/useGroupLoanAdvanceActions.ts` (new)
Three actions — `repayWithAdvance`, `reverseAdvanceRepayment`, `correctRepayment` — with the exact same call shape as `useGroupFundActions`'s existing actions (`(fundId, eventId, input) => Promise<...>`, success/failure toasts via `lib/toast`, errors logged via `lib/errors.logError`). Differences from `useGroupFundActions`, all deliberate:
- No `loadGroupFund` / `commitGroupFundWrite` / offline outbox — the server does its own read, inside its own transaction, and is the sole writer.
- `useNetwork()`'s `isOnline` is checked **before** ever attempting the call (`guardGroupLoanAdvanceOp`), not left to fail at the fetch layer — an explicit, immediate refusal, not a timeout the user has to wait out.
- An `inFlight` ref (keyed by the request's own idempotency id — the minted event id, or the target id for reverse/correct) refuses a second submission of the *same* operation while one is outstanding, while still allowing two *different* operations to run concurrently.
- `alreadyApplied: true` is treated as an ordinary success (same toast), never surfaced as an error — the whole point of that field.

**Event ids are never minted inside this hook.** Exactly like `useGroupFundActions`'s `addContribution(fundId, eventId, input)`, the caller supplies `eventId`/`targetEventId` (minted once via `newGroupFundEventId`, the same existing id mint already used for every other Group Fund write) and the hook reuses it on every retry — "never retry blindly with a new event id" is satisfied structurally: there is no code path in this hook that could mint one.

**`expectedLoanVersion` is always threaded through** as an optional parameter on all three actions; a future caller that has the loan's current `version` on hand should always pass it (Phase 3B.1's fast-fail concurrency check).

## Online-only execution

- No offline queue, no retry loop, anywhere in this phase's code — confirmed by reading every line of both new files; neither touches `lib/commitMutations.ts`, `lib/writeOutbox.ts`, or any outbox/journal API.
- `guardGroupLoanAdvanceOp` refuses immediately when `isOnline` is false, before any network attempt.
- `requestGroupLoanAdvanceOp` itself has no retry logic; exactly one `fetch` per call, confirmed by a dedicated test ("never retries on its own").
- **Normal Group Fund operations are completely untouched.** `hooks/useGroupFundActions.ts`, `services/groupFunds/groupFundStore.ts`, and `shared/utils/groupFundWrites.ts` have zero changes in this phase. Nothing redirects a plain repayment, a disbursement, a contribution or an ordinary reversal through the new remote endpoint — there is no shared code path between `useGroupFundActions` and `useGroupLoanAdvanceActions` other than the Group Loan type imports.

## Production safety

- `GROUP_LOAN_ADVANCE_OPS_ENABLED` was not touched, set, or referenced from any new client code — the server's own gate (3B.1) is untouched and still the only thing that would ever allow this endpoint to actually do anything in production.
- The 503 response is handled as a first-class, expected outcome (`groupLoanAdvanceRemote.test.ts`, "handles the disabled (503) response clearly, without crashing") — calling these new hook actions today, against the real deployed Netlify environment, will always return this 503 and the clear message "This isn't available yet. Please use the usual way to record this.", exactly as intended until Phase 3B.3 clears it.
- Nothing was deployed. No Netlify, Firebase, or CI configuration changed in this phase.

## Tests and exact results

| Command | Result |
|---|---|
| `npx vitest run shared/utils/groupLoanAdvanceGuard.test.ts services/groupFunds/groupLoanAdvanceRemote.test.ts netlify/functions/group-loan-advance-ops.test.ts shared/utils/groupLoanAdvanceOpsCore.test.ts` | **4 files, 42 passed** (8 + 12 new this phase, 9 + 13 from 3B.1 confirmed unaffected) |
| `npx tsc -p tsconfig.json --noEmit` | **exit 0**, no errors |
| `npx vitest run` (full repository suite) | **693/693 files, 9,619/9,619 passed, 0 failed** |

**Coverage against the brief's test list:**
- Request construction and authentication → `groupLoanAdvanceRemote.test.ts`, "sends a Bearer token... and the exact request body".
- Correct loan version transmission → the request body assertion includes `expectedLoanVersion`; `guardGroupLoanAdvanceGuard.test.ts`'s fixtures and the hook's signatures thread it through on every action.
- Offline rejection → `groupLoanAdvanceGuard.test.ts`, "refuses immediately when offline".
- Duplicate submission prevention → `groupLoanAdvanceGuard.test.ts`, "refuses a duplicate submission... while one is already in flight" / "allows two different requests in flight at once".
- `alreadyApplied` success handling → `groupLoanAdvanceRemote.test.ts`, "surfaces a successful response, including alreadyApplied" (treated identically to a fresh success).
- Validation and server errors → the issue-mapping tests (own codes, and the `groupFundIssueMessage` fallback for builder-level codes), plus 401/503/generic-500 tests.
- Network failure and retry behaviour → the `TypeError`/`AbortError` tests, plus "never retries on its own".
- Successful data refresh → the server's success response already returns the fresh `fund`/`loan` (Phase 3B.1's own documents, now with `id` restored — see below); a caller updates its local state from that response directly. No additional cache-refresh mechanism was built, since there is no screen yet to hold such a cache.
- Regression of ordinary Group Fund operations → confirmed by the full repository suite (next line) and by inspection: zero lines changed in `useGroupFundActions.ts`, `groupFundStore.ts`, or `groupFundWrites.ts`.

## One small completion to the Phase 3B.1 contract

While wiring the client, found that `group-loan-advance-ops.ts`'s success response omitted the document `id` on `fund`/`loan` (Firestore's `.data()` never includes it) — every other place in this codebase that loads a `GroupFund`/`GroupLoan` adds it back (`services/groupFunds/groupFundStore.ts`'s `loadGroupFund`/`loadGroupFundLoan`). Fixed `readCurrent`'s real binding to match that existing pattern, so the response is a drop-in `GroupFund`/`GroupLoan`, not a near-miss the client would have had to patch up itself. This is the only change to Phase 3B.1's own files; the 3B.1 test suite (13 tests) was re-run and still passes unmodified in behavior (its fake `readCurrent` was updated the same way, for consistency, not because any assertion required it).

## Files changed
| File | Change |
|---|---|
| `services/groupFunds/groupLoanAdvanceRemote.ts` | **New.** The HTTP client and response contract |
| `services/groupFunds/groupLoanAdvanceRemote.test.ts` | **New.** 12 tests |
| `shared/utils/groupLoanAdvanceGuard.ts` | **New.** Pure sign-in/offline/duplicate-submission guard |
| `shared/utils/groupLoanAdvanceGuard.test.ts` | **New.** 8 tests |
| `hooks/useGroupLoanAdvanceActions.ts` | **New.** The three actions, matching `useGroupFundActions`'s shape |
| `netlify/functions/group-loan-advance-ops.ts` | `readCurrent`'s real binding now includes `id` on `fund`/`loan` (see above) |
| `netlify/functions/group-loan-advance-ops.test.ts` | Its fake `readCurrent` updated to match, for consistency |
| `docs/GROUP_LOAN_PHASE_3B_2.md` | **New**, this document |

No change to `shared/utils/groupFundWrites.ts`, `services/groupFunds/groupFundStore.ts`, `hooks/useGroupFundActions.ts`, `firestore.rules`, Supabase, or any UI/screen/navigation file.

## Remaining limitations
1. **No screen calls `useGroupLoanAdvanceActions` yet.** It is a complete, tested integration point with nothing wired to its other end — by design, per this phase's scope and the project's standing UI boundary.
2. **The endpoint is still disabled in production** (Phase 3B.1's gate, untouched). Every real call from this new hook today returns 503.
3. **No live, end-to-end run against a deployed function exists** — all tests use fakes/mocks (fetch, Firebase auth, the Netlify function's own ports). This matches Phase 3B.1's own testing approach and the explicit "do not deploy" boundary.
4. **`alreadyApplied` is not surfaced distinctly to the user** — both outcomes show the same success toast. This was a deliberate choice (the brief: "Handle `alreadyApplied` as a successful result"), not an oversight; a future screen could still read the field from the hook's return value if it ever needs to.

## Phase 3B.3 prerequisites
Per `GROUP_LOAN_PHASE_3B_1.md`'s own recommendation, unchanged:
- Verify the Supabase dual-write (`createServerPush(serverPushPorts(db))`) actually reaches a real Supabase project from this function, with parity/shadow checks, before ever setting `GROUP_LOAN_ADVANCE_OPS_ENABLED=true` anywhere but a test.
- Only after that: decide whether to build the actual screen/UI that calls `useGroupLoanAdvanceActions` (a separate, explicitly UI-scoped phase, not implied by 3B.3 itself).

**Stopping here, as instructed. Not starting Phase 3B.3. Waiting for review.**
