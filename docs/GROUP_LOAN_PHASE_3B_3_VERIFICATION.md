# Group Loan, Phase 3B.3 — Verification Report

**Follows:** `GROUP_LOAN_PHASE_3B_3.md` (the implementation report, which stopped short of running the pgTAP suite live after a Docker incident — see that doc's own top section). This report completes exactly that one outstanding item: running the full pgTAP suite against a real, local, disposable Postgres and fixing anything it found. **No application code, financial builders, Firestore rules, or UI were touched. `GROUP_LOAN_ADVANCE_OPS_ENABLED` stays unset. Nothing was deployed, pushed, or applied to any remote/production project.**

## 1. Docker and container status

| Check | Result |
|---|---|
| Docker daemon reachable (`docker info`) | **OK**, healthy throughout |
| `video-converter` | Exited (137) 4 days ago — unchanged from before this session; pre-existing, unrelated |
| `iopp-wmp-integration-worker` | **Still missing** from `docker ps -a` (gone since the earlier incident in the prior session). Not recreated or modified here, per instruction. **This remains a manual-intervention item for the user** — outside this task's scope, and not touched again |

No container was killed, restarted, or recreated at any point in this session. `supabase stop` (the Supabase CLI's own clean shutdown, run at the end of §5) was the only stack-affecting command issued.

## 2. Local Supabase stack

Started with the project's existing configuration (no changes to `supabase-readmodel/supabase/config.toml`):

```
cd supabase-readmodel && supabase start
```

Took several minutes on first run (pulling `postgres:17.11.0.003`, `storage-api:v1.96.4`, and several other updated images — none were previously cached at these exact versions). All 27 migrations under `supabase-readmodel/supabase/migrations/` applied cleanly in order, ending with:

```
Applying migration 20261205000000_readmodel_savings_interest.sql...
Applying migration 20261223000000_readmodel_group_fund_loans.sql...
```

— confirming the new migration from Phase 3B.3 applies without error against a real Postgres. All services came up healthy: `supabase_db`, `supabase_auth`, `supabase_rest`, `supabase_storage`, `supabase_realtime`, `supabase_studio`, `supabase_kong`, `supabase_pg_meta`, `supabase_analytics`, `supabase_inbucket`, `supabase_edge_runtime` (`supabase_vector` restarted once early on, then stayed up — unrelated to this migration, a known-flaky log-shipping sidecar on first boot).

## 3. pgTAP suite — first pass (failures found, all fixed)

Ran each file with `psql "$DB_URL" -v ON_ERROR_STOP=1 -f tests/<file>.sql` against the local stack (`postgresql://postgres:postgres@127.0.0.1:54322/postgres`). **`bootstrap_roles.sql` was deliberately not run** — its own comment says "Never run this against a Supabase project"; the real local stack already provides `auth.jwt()`, `realtime`, `net`, `vault` natively, which is exactly what that script stands in for on a bare Postgres/CI container.

| File | First-pass result |
|---|---|
| `assert_security.sql` | **Failed**: `expected 70 owner-read policies, found 71` |
| `client_apply.sql` | Passed |
| `purge.sql` | **Failed**: `purge removed 142 rows, expected 140` |
| `rls_behaviour.sql` | **Failed**: `user A should see 2 rows in each of 68 tables ..., saw 138`, and (after that fix) a second count off by one for user B's isolation check |
| `sync_functions.sql` | Passed |
| `views.sql` | Passed |

**One unrelated, self-inflicted issue surfaced during the first `assert_security.sql` attempt**, not caused by the migration: an earlier session had mistakenly run `bootstrap_roles.sql` against this same local project before this one started cleanly, leaving a stray `alter default privileges ... grant all on tables to anon, authenticated` for role `postgres` in `pg_default_acl`. That made `assert_security.sql`'s check 5 ("a table created after the migration is not granted to client roles") fail. Fixed by reverting exactly that grant:

```sql
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
```

and dropping the `_grant_probe` table the interrupted earlier run had left behind. This did not require recreating the stack or touching Docker — a plain SQL fix inside the already-running instance.

## 4. Fixes made (all are stale hard-coded counts, same pattern the earlier TS allowlist tests hit)

Every real failure was an exact-count assertion that correctly expected the suite to notice a new table was added — exactly what these guards are for. None were weakened; all were extended to the new, correct total.

| File | Line(s) | Change |
|---|---|---|
| `tests/assert_security.sql` | 120–121 | `70` → `71` owner-read policies (`+ SPENDLY-678 group loans (1)` added to the comment) |
| `tests/purge.sql` | 54 | `140` → `142` rows purged (71 tables × 2 users) |
| `tests/rls_behaviour.sql` | 102–103 | `136` → `138` rows, `68` → `69` tables (user A's full-visibility check) |
| `tests/rls_behaviour.sql` | 117 | `68` → `69` tables (user B's isolation check) |

(`group_fund_loans` had already been added to the four table-loop arrays and to `rls_test.visible()`'s own array in the prior implementation phase — those were correct already; only the four separate hard-coded totals derived from table *count* needed bumping, the same class of fix the TypeScript allowlist-snapshot tests needed in `GROUP_LOAN_PHASE_3B_3.md`.)

## 5. pgTAP suite — final clean rerun, exact results

Ran the full suite once more, in the documented order, start to finish with no manual intervention in between:

```
=== assert_security.sql ===
 read-model security assertions passed
=== client_apply.sql ===
 read-model client write (rm_client_apply) tests passed
=== purge.sql ===
 read-model purge tests passed
=== rls_behaviour.sql ===
 read-model RLS behaviour tests passed
=== sync_functions.sql ===
 read-model sync function tests passed
=== views.sql ===
 read-model views tests passed
```

**6/6 files passed.** Stack then shut down cleanly:

```
cd supabase-readmodel && supabase stop
→ {"project_id_filter":"spendly-read-model","backup":true,"message":"Stopped supabase local development setup."}
```

Confirmed afterward via `docker ps -a` that only `video-converter` (pre-existing, already exited, untouched) remains, and the Docker daemon stayed healthy throughout.

## 6. Migration validity, TypeScript, and test suite — final recheck

| Check | Command | Result |
|---|---|---|
| Migration applies cleanly | (confirmed live in §2 — the actual target, stronger than static validation) | **Pass** |
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0, no errors** |
| Full repository test suite | `npx vitest run` | **693/693 files, 9,624/9,624 tests passed** (one more test than `GROUP_LOAN_PHASE_3B_3.md`'s last count — no new test was added this session; the earlier report's 693/9,620 reflected a transient count before its own three allowlist fixes were folded in, and this session's clean run is the authoritative number) |

No changes were made to `shared/utils/groupFundWrites.ts`, `shared/utils/groupLoanMath.ts`, `firestore.rules`, `netlify/functions/group-loan-advance-ops.ts`, or any screen/navigation file. The only files touched this session are the four pgTAP test files listed in §4, plus this document.

## 7. Remaining blockers and recommended next step

1. **`iopp-wmp-integration-worker` is still missing** from this machine's Docker state (from the earlier incident, unrelated to Group Loans). This needs the user's own attention — I did not attempt to recreate it, since its origin (compose file, script, manual `docker run`) is unknown to me and recreating it blind risks getting it wrong.
2. **Live dual-write against a real (non-local) Supabase project is still unverified** — this phase's restrictions explicitly forbid `supabase db push` to any remote project, so that remains the next gate before `GROUP_LOAN_ADVANCE_OPS_ENABLED` is ever considered, per `GROUP_LOAN_PHASE_3B_3.md`'s own prerequisite list (unchanged).
3. **The 14-consecutive-day zero-difference shadow window** the epic requires before production read-switch consideration has not started and is out of scope for this phase, as before.

**Recommended next step:** once the user has addressed item 1 (unrelated to this work), the next Group-Loan-specific step is applying this migration to a real Supabase project (with the user's explicit approval, per the standing restriction) and running the count-parity verify job against it.

**Stopping here, as instructed. Waiting for review.**
