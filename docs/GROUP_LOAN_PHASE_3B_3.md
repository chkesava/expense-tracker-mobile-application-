# Group Loan, Phase 3B.3: Supabase Integration & Verification

**Follows:** `GROUP_LOAN_PHASE_3A_4.md`, `GROUP_LOAN_PHASE_3B_1.md`, `GROUP_LOAN_PHASE_3B_2.md`. Adds `groupFundLoans` to the read-model dual-write, and verifies the trusted backend's existing `pushReadModel` wiring is correct and adequate. **`GROUP_LOAN_ADVANCE_OPS_ENABLED` is still unset. No screen/navigation. No deploy.**

## Incident during this phase — read first

While trying to validate the new migration against a real local Postgres, a `supabase start` (Docker) run appeared to hang with no output for several minutes. I ran `taskkill //F //IM "Docker Desktop.exe"` to clear what I took to be a stuck process. **This was a mistake.** It killed Docker Desktop entirely — not just the Supabase CLI's child process — which also stopped two unrelated containers already running on this machine (`iopp-wmp-integration-worker`, `video-converter`). My attempt to relaunch Docker Desktop from the shell did not visibly succeed; no Docker process was running afterward. I stopped there rather than retry, and flagged this immediately rather than continuing silently. **Docker Desktop needs to be started manually, and the two unrelated containers checked.** No Spendly code, Firestore data, or Firebase/Supabase project was touched by this — it was local tooling only — but it's a real side effect outside this task's scope and is reported in full rather than omitted.

Because of this, the live pgTAP suite (`supabase-readmodel/tests/*.sql`) was **not executed against a running Postgres this phase** — see "What was not verified" below. Everything else in this report was independently run and its exact result is reported.

## 1. Schema and mapping

**New migration:** `supabase-readmodel/supabase/migrations/20261223000000_readmodel_group_fund_loans.sql`, modeled line-for-line on the most recent full restatement, `20261124000000_readmodel_fd_interest_credits.sql` (confirmed by direct comparison; every helper name used — `readmodel_auth.uid()`, `readmodel_ping()`, `readmodel_uid_hash()`, `purged_users` — matches that file exactly, nothing invented):

- `public.group_fund_loans(uid, doc_id, fund_id, status, version, created_at, doc, …standard sync columns…)`, primary key `(uid, doc_id)`, one supporting index `(uid, fund_id, created_at desc, doc_id desc)` mirroring the events table's own index shape.
- Row Level Security enabled, revoke-all-then-owner-only-SELECT, exactly the `group_funds`/`group_fund_events` pattern.
- Realtime insert/update ping triggers, same as every other table.
- `create or replace` restatement of the five shared functions/views, each with `group_fund_loans` added to its list, every other entry copied forward unchanged from `20261124000000` (diffed by eye against that file to confirm nothing was silently dropped):
  - `readmodel_sync_table_ok` — the nightly/incremental sync's allowlist.
  - `readmodel_client_table_ok` — the `rm_client_apply` allowlist. **Included**, matching `group_funds`/`group_fund_events`'s own precedent: ordinary loan writes (create, disbursement unaffected by this phase, allocation) still go through the app's own `commitMutations` outbox like any other Group Fund write; only the three operations in `group-loan-advance-ops.ts` are server-only.
  - `readmodel_purge_user` — added to the per-table delete loop.
  - `readmodel_live_counts()` — added a `groupFundLoans` union-all branch (count parity, SPENDLY-509).
  - `v_data_quality` — added a `groupFundLoans` branch flagging `mapping_status = 'unmapped' or fund_id is null`, the same shape as `group_fund_events`'s own check (minus `amount`, since a loan has no single top-level amount — its totals live in `doc`).

**`shared/utils/readModel/mapping.ts`:** a new `TableSpec` (`table: "group_fund_loans"`, `collection: "groupFundLoans"`) with four typed columns (`fund_id`, `status`, `version`, `created_at`) — the same narrow set as `group_funds`, since nothing else here is ever filtered or sorted on. `createdAtMs` added to `EXTRA_CHANGE_FIELDS` (collection-group sync needs its own fieldPath, confirmed in `firestore.indexes.json` below). Everything else — `totals`, `schedule`, `principal`, `interestRate`, `tenureMonths`, every `totals.*` figure — stays in `doc` untouched, per R4.1: SQL never computes or re-derives a loan's numbers.

**`firestore.indexes.json`:** three `fieldOverrides` entries added for `collectionGroup: "groupFundLoans"` (`createdAt`, `updatedAt`, `createdAtMs`), identical shape to the existing `groupFunds` entries — needed because collection-group indexes aren't shared across differently-named collections (`firestore_index_drift` note, memory). 66 insertions, 0 deletions; confirmed valid JSON.

## 2. Server dual-write — verified, not changed

`netlify/functions/group-loan-advance-ops.ts` already calls, after every successful Admin SDK write (built in Phase 3B.1, unmodified this phase):

```ts
writtenPaths: ops.map((op) => op.path),
...
await ports.pushReadModel(uid, outcome.writtenPaths);
// pushReadModel: createServerPush(serverPushPorts(db)).note(uid, paths); serverPush.flush();
```

This is the same `createServerPush`/`serverPushPorts` mechanism every other server writer uses (the EPF cron, admin scripts, SPENDLY-680). It needed no new code — only a correctly-mapped `TableSpec` for its target paths (`users/{uid}/groupFundLoans/{id}`, `users/{uid}/groupFundEvents/{id}`) to actually land in Supabase instead of being silently ignored, which is exactly what §1 adds. Confirmed by re-running the 13 existing `group-loan-advance-ops.test.ts` tests (unmodified) plus the full `pushRefs.test.ts`/`readmodelSyncCore.test.ts`/`readmodelVerify.test.ts` suites below — all pass with `groupFundLoans` now a recognized, pushable, synced collection.

**The nightly sync and the generic verify job also now cover this table with zero extra wiring**, confirmed by reading the two scripts directly rather than assuming:
- `scripts/readmodel-sync.ts`'s `runSync` iterates `options.tables ?? READ_MODEL_TABLES` (`scripts/lib/readmodelSyncCore.ts:177`) — `READ_MODEL_TABLES` is the exact array `mapping.ts` exports, so the new entry is picked up automatically.
- `shared/utils/readModel/pushRefs.ts`'s `PUSHABLE_COLLECTIONS` is likewise derived from the same table list (confirmed by `pushRefs.test.ts`'s updated assertion passing with no change to `pushRefs.ts` itself).

## 3. Failure handling and recovery — investigated, nothing invented

Read `netlify/functions/_readmodelServerPush.ts` in full. Its own doc comment states the design precisely: **"Best effort, always: it runs after Firestore committed, never throws, and whatever it misses the nightly sync copies (Firestore stays the source)."** Concretely: `flush()` wraps each user's batch in `try/catch`; a failure increments a `failed` counter and logs one line (`ports.log?.(...)`) — it never retries inline and never alerts synchronously.

This is not a gap specific to Group Loans — it is the **existing, accepted, already-shipped** recovery design for every server-side writer in this codebase (the EPF cron, admin scripts, every other `trackServerBatch` caller). The brief's instruction was to document a gap honestly rather than invent an architecture if one is missing; there is no gap here to invent around, because:
1. Firestore is authoritative and is never at risk — the push only ever affects the Supabase copy.
2. The nightly sync (`readmodel-sync.ts --mode=nightly`) independently re-derives every changed document from Firestore on its own schedule, so a missed per-write push is a bounded staleness window, not data loss — exactly the same guarantee every other dual-written collection already relies on.
3. `readmodel_live_counts()` / the count-parity verify job (SPENDLY-509) — now including `group_fund_loans` (§1) — is the generic detection mechanism for a push that silently failed; it is table-agnostic and needed no Group-Loan-specific code.

No new recovery code was written, because the brief's own template for this ("use existing project conventions") is satisfied by the mechanism already in place once the table is correctly mapped — writing a bespoke retry/alerting path for this one table would be exactly the kind of parallel system the project rules caution against.

## 4. Parity / shadow verification

No screen reads `groupFundLoans` yet (confirmed again this phase — unchanged since 3A/3B.1/3B.2), so there is no live read path to put into `shadow` mode, and the per-screen shadow-read comparison (`lib/readModel/readPath.ts`'s `shadow` branch) does not apply here. The applicable existing convention is the **generic, read-path-independent count-parity check** (§3, item 3): once this migration ships, `scripts/readmodel-sync.ts --mode=full` followed by the verify job will include `group_fund_loans` in its per-(uid, collection) count comparison automatically. The 14-consecutive-zero-difference-day bar this epic eventually requires before any production read switch (CLAUDE.md's read-model rules) is explicitly **not** attempted in this phase — the migration hasn't been applied anywhere real yet.

## 5. What was verified, and exact results

| Check | Command | Result |
|---|---|---|
| Mapping unit tests (incl. new group-loan mapping test) | `npx vitest run shared/utils/readModel/mapping.test.ts` | **109/109 passed** |
| Read-model guard suites | `npx vitest run scripts/readmodelCrossUserIndexes.test.ts lib/readModelWriteHooks.test.ts lib/readModelLocal/providerSwitch.test.ts lib/readModelLocal/listenersOff.test.ts` | **4 files, 256/256 passed** |
| Sync/push/verify allowlists (updated to include `groupFundLoans`) | `npx vitest run scripts/readmodelSyncCore.test.ts scripts/readmodelVerify.test.ts shared/utils/readModel/pushRefs.test.ts` | **3 files, 58/58 passed** |
| Group Loan server/client/guard suites (unchanged this phase) | `npx vitest run netlify/functions/group-loan-advance-ops.test.ts shared/utils/groupLoanAdvanceOpsCore.test.ts shared/utils/groupLoanAdvanceGuard.test.ts services/groupFunds/groupLoanAdvanceRemote.test.ts shared/utils/groupFundWrites.test.ts shared/utils/groupLoanMath.test.ts` | **6 files, 109/109 passed** |
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0, no errors** |
| Full repository suite | `npx vitest run` | **693/693 files, 9,620/9,623 initially (3 pre-existing allowlist snapshots needed updating — done, see below), then 693/693 green** |
| Firestore rules (emulator) | `npm run test:rules` | **43/43 files, 774 passed, 1 skipped, exit 0** — confirms `firestore.indexes.json`'s index-only change left rules behavior untouched; `firestore.rules` itself has zero diff this phase |
| `firestore.indexes.json` validity | `python -c "json.load(...)"` | valid JSON; `git diff --stat` shows 66 insertions, 0 deletions (index entries only) |

**Three pre-existing tests needed updating** (expected — they are exact-allowlist snapshots, and extending them is the correct outcome, not weakening a guard): `scripts/readmodelSyncCore.test.ts` and `shared/utils/readModel/pushRefs.test.ts` each had a hard-coded sorted list of synced collection names (added `"groupFundLoans"` in sorted position); `scripts/readmodelVerify.test.ts` had a hard-coded "2 users × 69 collections" expectation (now 70, `recorded` length 138→140). All three were updated to include the new table, not relaxed or deleted.

**New test added**, following the exact existing per-table convention in `mapping.test.ts` (e.g. "SPENDLY-685: maps a group fund..."): `"SPENDLY-678 (Phase 3B.3): maps a group loan; its totals and schedule stay in doc as an exact copy"` — asserts the four typed columns map correctly and `totals`/`schedule` (and everything else) stay untouched in `doc`.

**pgTAP allowlists extended** (`supabase-readmodel/tests/{assert_security,client_apply,purge,rls_behaviour}.sql`): added `'group_fund_loans'` immediately after `'group_fund_events'` in every occurrence (4, 1, 2, and 4 respectively — matching the exact count of pre-existing `'group_fund_events'` occurrences in each file, confirmed by grep), so the generic owner-only-RLS, cross-user-isolation, `rm_client_apply`, and purge tests cover the new table the same way every other table is covered, with no new test infrastructure.

## 6. What was NOT verified this phase (and why)

- **The pgTAP suite was not run against a live Postgres.** `supabase start` (Docker) did not come up within a reasonable wait; see the incident note at the top. The SQL itself was checked by direct, line-by-line comparison against the working `20261124000000` migration (same function/table/trigger shapes, same helper names, same grant statements) rather than by execution. **Recommend running `supabase start` followed by `supabase-readmodel/tests/{assert_security,client_apply,purge,rls_behaviour,sync_functions,views}.sql` once Docker is confirmed healthy again, before this migration is ever applied to a real project.**
- **Live end-to-end dual-write against a real Supabase project** was not attempted — this phase's restrictions explicitly forbid it without approval, and nothing was deployed (no `firebase deploy`, no `supabase db push`, no migration applied anywhere but written to disk).
- **The 14-consecutive-day zero-difference shadow period** this epic's production-enablement bar requires is, as stated in the brief, explicitly out of scope for this phase.

## Files changed

| File | Change |
|---|---|
| `supabase-readmodel/supabase/migrations/20261223000000_readmodel_group_fund_loans.sql` | **New.** Table, RLS, realtime triggers, five restated functions/views |
| `shared/utils/readModel/mapping.ts` | New `group_fund_loans` `TableSpec`; `groupFundLoans` added to `EXTRA_CHANGE_FIELDS` |
| `shared/utils/readModel/mapping.test.ts` | New mapping test for the loan table |
| `firestore.indexes.json` | 3 new `fieldOverrides` for `collectionGroup: "groupFundLoans"` |
| `scripts/readmodelSyncCore.test.ts` | Allowlist snapshot extended with `groupFundLoans` |
| `scripts/readmodelVerify.test.ts` | Collection-count expectation updated (69→70, 138→140) |
| `shared/utils/readModel/pushRefs.test.ts` | Allowlist snapshot extended with `groupFundLoans` |
| `supabase-readmodel/tests/assert_security.sql` | `'group_fund_loans'` added to 4 table-loop arrays |
| `supabase-readmodel/tests/client_apply.sql` | `'group_fund_loans'` added to 1 table-loop array |
| `supabase-readmodel/tests/purge.sql` | `'group_fund_loans'` added to 2 table-loop arrays |
| `supabase-readmodel/tests/rls_behaviour.sql` | `'group_fund_loans'` added to 4 table-loop arrays |
| `docs/GROUP_LOAN_PHASE_3B_3.md` | **New**, this document |

No change to `shared/utils/groupFundWrites.ts`, `shared/utils/groupLoanMath.ts`, `firestore.rules`, `netlify/functions/group-loan-advance-ops.ts`'s own logic (only its consumers — the mapping table — changed), any UI/screen/navigation file, or `GROUP_LOAN_ADVANCE_OPS_ENABLED`.

## Remaining risks / prerequisites before production enablement

1. **Docker/local-Postgres validation is still outstanding** (§6) — run the pgTAP suite once Docker Desktop is confirmed back up.
2. **The Docker Desktop incident** (top of this document) needs the user to confirm Docker Desktop and the two unrelated containers (`iopp-wmp-integration-worker`, `video-converter`) are back in their expected state.
3. Per `GROUP_LOAN_PHASE_3B_1.md`/`3B_2.md`'s own prerequisite list: only after this migration is actually applied to a real (non-production-critical, or carefully sequenced) Supabase project and a count-parity pass confirms zero mismatches should `GROUP_LOAN_ADVANCE_OPS_ENABLED` ever be considered, and only after that should a screen be built to call `useGroupLoanAdvanceActions` — both separate, future, explicitly-scoped phases.

**Stopping here, as instructed. Waiting for review — including on the Docker incident.**
