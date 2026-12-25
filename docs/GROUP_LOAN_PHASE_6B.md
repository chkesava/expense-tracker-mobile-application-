# Group Loan, Phase 6B: Remove Retired Organiser Advance Backend Plumbing

**Follows:** `GROUP_LOAN_PHASE_5F.md` (the audit) and `GROUP_LOAN_PHASE_6A.md` (which retired the organiser-advance mechanic at the write-builder level, but left the `repay_with_advance` trusted-backend request mode in place as a permanently-refusing stub, deferring its full removal to this phase). Nothing committed, nothing deployed, no Firestore rules, no Supabase schema, no migration, `GROUP_LOAN_ADVANCE_OPS_ENABLED` untouched.

## 1. Files changed and functionality removed

- **`shared/utils/groupLoanAdvanceOpsCore.ts`**:
  - Removed the `repay_with_advance` variant from `GroupLoanAdvanceOpRequest` entirely (it used to carry `eventId`/`input: LoanRepaymentInput`).
  - `planGroupLoanAdvanceOp` no longer has a `repay_with_advance` branch — only `reverse_repayment` and `correct_repayment` remain, as a plain `if`/`else`.
  - `checkOwnership` no longer conditions the target-event-mismatch checks on `request.mode !== "repay_with_advance"` — both surviving modes always carry a target event, so the check now always applies.
  - Removed the `advance_required` issue code from `GroupLoanAdvanceOpIssue` — nothing can produce it anymore.
  - Removed the now-unused `LoanRepaymentInput` import.
  - Updated the module's own doc comment and `planGroupLoanAdvanceOp`'s doc comment to describe the two-mode reality, citing this phase.

- **`netlify/functions/group-loan-advance-ops.ts`**:
  - `parseRequest` no longer recognizes `"repay_with_advance"` as a mode at all — a request with that shape now falls through to `return null`, which the handler reports as a malformed body (400, `{ error: "Malformed request." }`), not a planned-and-refused request.
  - `readRequestDocs`'s `if (request.mode !== "repay_with_advance")` conditional (which used to skip reading the target event for that one mode) is removed — both surviving modes always read a target event, so the read is now unconditional.
  - Removed the now-unused `LoanRepaymentInput` import.
  - Updated the module's own doc comment.

- **`hooks/useGroupLoanAdvanceActions.ts`**: removed the `repayWithAdvance` callback entirely and its `LoanRepaymentInput` import; the hook now returns only `{ reverseAdvanceRepayment, correctRepayment }`. Updated the module's own doc comment.

- **`shared/utils/groupLoanAdvanceGuard.ts`**: `requestKeyOf` no longer branches on mode (`request.mode === "repay_with_advance" ? request.eventId : request.targetEventId`) — it's now simply `request.targetEventId`, since that's the only id either surviving mode carries.

- **`services/groupFunds/groupLoanAdvanceRemote.ts`**: removed the now-dead `advance_required` entry from `OWN_ISSUE_TEXT` (nothing can produce that issue anymore) and updated the module's own doc comment.

- **`hooks/useGroupFundActions.ts`** (found during the repo-wide reference search, not in the brief's literal file list, but a direct consequence of it): `recordLoanRepayment`'s doc comment still referenced `useGroupLoanAdvanceActions.repayWithAdvance` (now-removed) and its input type was still `Omit<LoanRepaymentInput, "advance">` — a stale leftover from Phase 6A that this phase's "search the repository for remaining references" step surfaced. Updated the comment and simplified the type to plain `LoanRepaymentInput` (the `Omit` was already a no-op since `advance` doesn't exist on the type).

## 2. Tests updated

- **`shared/utils/groupLoanAdvanceOpsCore.test.ts`**: removed the entire `"planGroupLoanAdvanceOp — repay_with_advance (retired, Phase 6A)"` describe block (3 tests) — the mode it tested no longer exists in the request type at all, so there's nothing left to construct. A comment notes that the ownership/version-check coverage those tests incidentally proved continues via the `reverse_repayment`/`correct_repayment` tests that remain.
- **`netlify/functions/group-loan-advance-ops.test.ts`**:
  - Renamed `REPAY_REQUEST` to `UNRECOGNIZED_MODE_REQUEST`, since posting that shape now hits `parseRequest`'s fallthrough, not mode-specific planning.
  - Replaced its use in transport/auth-layer tests (`"is disabled by default"`, `"rejects a missing Authorization header"`, `"rejects an invalid/expired token"`, `"a transaction that fails..."`) with `REVERSE_REQUEST`, since those tests need *some* request body but don't care which recognized mode it is.
  - `"refuses a fund/loan the caller doesn't own"` switched from `REPAY_REQUEST` to `REVERSE_REQUEST` — with the mode now unrecognized, that request would have hit "malformed body" before ever reaching the ownership check it was testing.
  - Replaced the old `"refuses repay_with_advance outright..."` test (which asserted `advance_required` from the planner) with a new one, **`"rejects a retired/unrecognized request mode as a malformed body (Phase 6B)"`**, asserting the new, correct behavior: `400`, `{ error: "Malformed request." }`.
- **`shared/utils/groupLoanAdvanceGuard.test.ts`**: replaced the `REPAY` fixture (typed as `mode: "repay_with_advance"`, no longer constructible) with `REVERSE`/`CORRECT` fixtures. `requestKeyOf`'s describe block now has one test covering both surviving modes instead of a separate repay-specific one. The "allows two different requests in flight" test now overrides `targetEventId` instead of the removed `eventId` field.
- **`services/groupFunds/groupLoanAdvanceRemote.test.ts`**: `REQUEST` (used purely for transport-layer tests — this module is mode-agnostic) switched from `mode: "repay_with_advance"` to `mode: "reverse_repayment"`.

## 3. Preserved functionality (verified, not assumed)

- **`reverse_repayment`** is completely intact: it still exists only to undo a **historical** advance-carrying repayment (one that predates Phase 6A's retirement of the write path) — `planGroupLoanAdvanceOp`'s `reverse_repayment` branch, its `not_an_advance_repayment` refusal for a plain repayment, and the underlying `buildReversal`/`repaymentUndo` logic are byte-for-byte unchanged. Verified by the still-passing `"records a successful reversal of a historical repayment-with-advance..."` test (uses the same `HISTORICAL_ADVANCE_EVENT` hand-fabricated fixture from Phase 6A) and the still-passing `"undoes the repayment and its advance together on the loan's own totals"` core test.
- **`correct_repayment`** is completely untouched — no line in its branch, its parsing, or its doc-reading path changed. Verified by the still-passing `"builds a reversal-plus-replacement plan that reconciles"` test and the retry/idempotency test, both unmodified in substance.
- **Authentication, ownership, idempotency, and version checks** for both surviving operations are intact: `ports.verifyIdToken`, duress-uid rejection, the `users/${uid}/...` path-derived ownership model, `txn.create()`-based idempotency, and `expectedLoanVersion` staleness checks were not touched anywhere in this phase — confirmed by diff review of `group-loan-advance-ops.ts` and `groupLoanAdvanceOpsCore.ts` outside the specifically-listed removals above.
- **Ordinary Group Funds contribution, payout, and repayment behavior** — untouched; no file in `shared/utils/groupFundWrites.ts` was edited this phase.

## 4. Remaining references, and why they remain

A repository-wide search for `repay_with_advance`/`repayWithAdvance` after all edits turns up only:
- **Explanatory comments** in the five source files changed above (each citing this phase and explaining the removal) — not reachable code.
- **Historical phase docs** (`GROUP_LOAN_PHASE_3A_4.md` through `GROUP_LOAN_PHASE_3B_4.md`, `GROUP_LOAN_PHASE_4C.md`, `GROUP_LOAN_PHASE_4A_UI_PLAN.md`, `GROUP_LOAN_PHASE_4G.md`, `GROUP_LOAN_PHASE_5A_AUDIT.md`, `GROUP_LOAN_PHASE_5C.md`, `GROUP_LOAN_PHASE_5E.md`, `GROUP_LOAN_PHASE_5F.md`, `GROUP_LOAN_PHASE_6A.md`) — left as-is; these are dated records of what was true in each phase and are never edited retroactively, per this project's own convention.
- **`supabase-readmodel/supabase/migrations/20261223000000_readmodel_group_fund_loans.sql`** — a comment inside the migration referencing the mechanic by name for context on why certain fields exist. Not a migration to run or alter this phase (Supabase schema explicitly out of scope); left untouched.

No other file — client, server, or shared — references the mode. Confirmed no active code path can construct a `repay_with_advance` request: the type can't express it, the client hook can't build it, the remote client has no mode-specific logic to break, and the server's own parser treats it as an unrecognized/malformed body if one ever arrived anyway (defense in depth, not relied upon as the primary guarantee).

## 5. Test results

| Suite | Result |
|---|---|
| Group Loan unit tests (`groupFundWrites`, `groupLoanMath`, `groupFundMath`, `groupFundModel`, `groupFundMessages`, `groupLoanAccounting`, `groupLoanPrincipals`, `groupLoanWrites`, `groupLoanAdvanceOpsCore`, `groupLoanAdvanceGuard`, `groupLoanNetWorth`, `groupLoanAdvanceRemote`, `netlify/functions/group-loan-advance-ops`) | **223/223 passed** (down from 227 in Phase 6A — exactly the 4 tests removed because the mode they tested no longer exists: 3 in `groupLoanAdvanceOpsCore.test.ts`, 1 in `groupLoanAdvanceGuard.test.ts`'s consolidated `requestKeyOf` block) |
| `firestore/groupFundLoans.rules.test.ts` (targeted) | **33/34 passed, 1 skipped** — unchanged from Phase 6A, since `firestore.rules` and its test file were not touched this phase |
| `npm run test:rules` (full, 43 files) | **773/774 passed, 1 skipped** — exact match to the Phase 6A baseline, no regression anywhere |
| `npx tsc -p tsconfig.json --noEmit` | **clean** |

No unexpected failure was weakened or worked around — every test change above either removed a test whose premise (the mode's existence) was gone, or adapted a fixture/assertion to the new, correct behavior (an unrecognized mode is now a malformed-body refusal, not a planned-and-refused one), confirmed by reading `group-loan-advance-ops.ts`'s actual `parseRequest`/`handleGroupLoanAdvanceOp` flow rather than guessed.

## 6. Limitations

- **The historical-data dependency flagged in Phase 6A is unchanged by this phase**: a loan with a pre-existing `advanced > advanceRepaid` balance still has no UI path to reimburse it (that gap is in `buildAdvanceReimbursement`'s removal, Phase 6A, not touched here). `reverse_repayment` (preserved this phase) only *undoes* a historical advance-carrying repayment; it does not pay one back.
- **Historical fields preserved, per instruction**: `GroupLoan.totals.advanced`/`advanceRepaid` and `GroupFundEvent.advanceAmount` remain in the type definitions, untouched, exactly as Phase 6A left them. No migration was introduced or considered.
- **Phase 5F's plan item 4** (deciding whether to eventually purge the historical fields once production data is confirmed clean) remains open and deferred to a future, separately-approved phase, as it was after Phase 6A.

**Stopping here per instruction — no commit, no deploy, no Phase 6C started.**
