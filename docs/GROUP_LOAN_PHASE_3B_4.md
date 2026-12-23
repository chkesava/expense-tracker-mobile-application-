# Group Loan, Phase 3B.4: Non-Production Supabase Integration Verification

**Follows:** `GROUP_LOAN_PHASE_3B_1.md`, `GROUP_LOAN_PHASE_3B_2.md`, `GROUP_LOAN_PHASE_3B_3.md`, `GROUP_LOAN_PHASE_3B_3_VERIFICATION.md`. **This document now reflects actual execution**, approved and carried out against local, disposable infrastructure only (Firestore emulator + local Supabase). Sections 1–6 below are the original plan (unchanged); §7 is new and reports what actually happened, what failed and was fixed, cleanup confirmation, and remaining risks.

## 1. Environment findings — do not assume any environment is safe

Inspected directly rather than assumed:

- **Supabase:** exactly **one** project is configured anywhere in this repository — `spmsgncjbnbkxvsbpqlu` (`docs/READMODEL_RUNBOOK.md:28`). It is referenced by `.github/workflows/readmodel-sync.yml` and `readmodel-health.yml` (the real nightly sync and health check), by the Netlify site's `READMODEL_SUPABASE_URL`/`READMODEL_SUPABASE_SERVICE_ROLE_KEY` (account-deletion purge), and by the app's own build (`EXPO_PUBLIC_READMODEL_SUPABASE_URL`/`EXPO_PUBLIC_READMODEL_SUPABASE_PUBLISHABLE_KEY` in `release.yml`/`web-deploy.yml`). **There is no second, staging, or non-production Supabase project anywhere in config.** This matches the existing "shared Firebase, no staging" fact already on file for Firebase — now confirmed true for Supabase as well.
- **Firebase:** one project, `expenseapp-27f94`, shared by dev and production (prior session's finding, unchanged).
- **Netlify:** no deploy-context branching for the `READMODEL_*` variables in `netlify.toml` — one set of values, used in every context.
- **Conclusion: the only environment that is actually safe for this phase's "non-production" testing is local and disposable** — the Firestore emulator (already the established convention: `firebase emulators:exec`, and `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` is already used elsewhere, e.g. `docs/READMODEL_RUNBOOK.md:133-136`'s `readmodel-set-mode.ts` examples) paired with a local Supabase stack via `supabase start` (exactly what `GROUP_LOAN_PHASE_3B_3_VERIFICATION.md` already used successfully for the pgTAP suite). **Neither touches the real `spmsgncjbnbkxvsbpqlu` project or the real Firestore project** — both are fully local Docker containers with their own throwaway Postgres/Firestore data, confirmed by `scripts/readmodel-sync.ts`'s own `firestoreSource()`: when `FIRESTORE_EMULATOR_HOST` is set it calls `initializeApp({ projectId: "demo-spendly" })`, a project id that only exists inside the emulator.
- `scripts/readmodel-sync.ts` already supports a **dry-run, in-memory sink** (`memorySink()`) when no Supabase key is given — reads and maps Firestore, writes nowhere — an existing zero-risk mode usable even without a local Supabase stack at all, for a narrower check (mapping only, not actual Postgres round-tripping).

## 2. The new migration and its dependencies — reviewed

`supabase-readmodel/supabase/migrations/20261223000000_readmodel_group_fund_loans.sql` (Phase 3B.3) depends only on objects every earlier migration already created and that this one restates in full, matching the established pattern exactly:
- `readmodel_auth.uid()`, `readmodel_ping()`, `readmodel_uid_hash()`, `public.purged_users` — all pre-existing, unchanged.
- The five shared functions/views it restates (`readmodel_sync_table_ok`, `readmodel_client_table_ok`, `readmodel_purge_user`, `readmodel_live_counts`, `v_data_quality`) were diffed line-by-line against the prior restatement (`20261124000000`) in Phase 3B.3 and confirmed to carry forward every existing table unchanged, adding only `group_fund_loans`.
- No new Postgres extension, role, or schema is introduced.
- **Already proven to apply cleanly** end-to-end in `GROUP_LOAN_PHASE_3B_3_VERIFICATION.md` §2 — all 27 migrations, including this one, applied without error on a fresh local Postgres (local Supabase, this same disposable approach).

Nothing further to review here; the schema side of this phase was already fully exercised in 3B.3's verification. This phase's remaining gap is specifically the **dual-write path** (`group-loan-advance-ops.ts` → Firestore emulator → `createServerPush`/`serverPushPorts` → local Supabase), which has not yet been run end-to-end with a real Admin SDK against a real (local) Firestore — only with fakes/mocked ports (3B.1/3B.2's own test suites).

## 3. Proposed verification plan — controlled, disposable, local only

### 3.1 Start the two local, disposable services

```
# Terminal 1 — Firestore emulator (demo project id, no real credentials)
firebase emulators:start --only firestore --project demo-spendly

# Terminal 2 — local Supabase (already proven in Phase 3B.3's verification)
cd supabase-readmodel && supabase start
```

Both are already-established local tooling in this repo; neither is new.

### 3.2 A small, disposable local harness (new file, not yet created)

`handleGroupLoanAdvanceOp` (the pure core in `netlify/functions/group-loan-advance-ops.ts:240`) takes an injected `ports` object, including `enabled: () => boolean` and `pushReadModel`. **This means the three operations can be exercised with a real Firestore Admin SDK (pointed at the emulator) and a real `createServerPush(serverPushPorts(db))` (pointed at the local Supabase REST endpoint) without ever setting `GROUP_LOAN_ADVANCE_OPS_ENABLED` anywhere real** — that flag only gates the real `handler`/real Netlify deployment (line 359), not this pure core, and this plan never calls the real `handler`.

Proposed new file: `scripts/group-loan-advance-ops-local-verify.ts` (a one-off, disposable harness, run manually, never deployed, never added to `scripts/bundle-netlify-fns.js` or any CI workflow):

```ts
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
const app = initializeApp({ projectId: "demo-spendly" });
const db = getFirestore(app);

// Seed one disposable test fund + loan (synthetic uid, e.g. "test-3b4-<timestamp>")
// using the existing buildCreateGroupLoan/buildLoanDisbursement builders directly
// against this emulator db — the same way groupLoanAdvanceOpsCore.test.ts's fixtures
// are shaped, just written for real this time.

const ports = adminPorts(db); // the function's own real binding (unchanged)
await handleGroupLoanAdvanceOp(repayWithAdvanceEvent, { ...ports, enabled: () => true });
await handleGroupLoanAdvanceOp(reverseRepaymentEvent, { ...ports, enabled: () => true });
await handleGroupLoanAdvanceOp(correctRepaymentEvent, { ...ports, enabled: () => true });

// Then read back: the emulator's Firestore document (authoritative) AND
// a direct REST GET against the local Supabase group_fund_loans/group_fund_events
// rows for the same synthetic uid, and diff them field-by-field.
```

This reuses `adminPorts(db)` — the function's own existing, unmodified real binding — rather than inventing a second write path; only `enabled` is overridden, and only in this disposable script.

### 3.3 Run the existing sync and count-parity verification against the same local pair

```
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-spendly \
READMODEL_SUPABASE_URL=http://127.0.0.1:54321 \
READMODEL_SUPABASE_SERVICE_ROLE_KEY=<the local SERVICE_ROLE_KEY supabase start printed> \
npx tsx scripts/readmodel-sync.ts --mode=full

FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-spendly \
READMODEL_SUPABASE_URL=http://127.0.0.1:54321 \
READMODEL_SUPABASE_SERVICE_ROLE_KEY=<same> \
npx tsx scripts/readmodel-sync.ts --mode=verify
```

Both flags/modes already exist (`--mode=full`, `--mode=verify`, per `readmodel-sync.yml`'s own `workflow_dispatch` options) — nothing new is introduced here, only pointed at local infrastructure instead of the real project.

### 3.4 Confirm Firestore stays authoritative and no financial number is recomputed

- Read back the emulator's `groupFundLoans`/`groupFundEvents` documents and the local Supabase `group_fund_loans`/`group_fund_events` rows for the same synthetic uid; assert the Supabase `doc` column's `totals`/`schedule` are byte-for-byte the same JSON as Firestore's (a copy, R4.1) — not re-derived.
- Confirm no SQL in the new migration computes a balance (already true by inspection in 3B.3; this step is the live-data cross-check of that inspection).
- Confirm the disbursement/repayment amounts seen by the harness's own direct Firestore read (ground truth) match what a client would compute via the existing builders — i.e., the dual-write changed nothing about the transaction's outcome.

## 4. Cleanup steps for test data

Everything in §3 is local and disposable; nothing to clean up on any real system. For the local containers themselves:

```
# Stop the Firestore emulator: Ctrl+C in its terminal (no persisted state by default).
cd supabase-readmodel && supabase stop   # same clean shutdown used in Phase 3B.3's verification
```

No `readmodel_purge_user` call against anything real is needed, since the synthetic uid (`test-3b4-<timestamp>`) never touches the real `spmsgncjbnbkxvsbpqlu` project or the real `expenseapp-27f94` Firestore project.

## 5. Risks

1. **Docker reliability** — the prior phase's incident (an interrupted image pull looking "stuck", followed by my own mistaken `taskkill` of Docker Desktop) is the direct reason this plan is being presented for approval before execution rather than just run. This time: no `taskkill`, no Docker Desktop restart, under any circumstance — confirmed instruction, already followed correctly once in the 3B.3 verification pass after that incident.
2. **A disposable harness script, even local-only, is still new code.** It will not be added to any bundler/CI classification list (unlike the real Netlify function), so it cannot accidentally ship or run in production — but it is still a new file in the repo tree; I'd keep it out of `scripts/` proper or clearly mark it as a one-off if the user would rather it live in a scratch location instead.
3. **No actual remote verification happens in this phase.** A real dual-write against the real `spmsgncjbnbkxvsbpqlu` project — the only way to fully close out "Supabase integration verified" — still requires separate, explicit approval and is not part of this plan.

## 6. Exact commands (summary)

| Step | Command |
|---|---|
| Start Firestore emulator | `firebase emulators:start --only firestore --project demo-spendly` |
| Start local Supabase | `cd supabase-readmodel && supabase start` |
| Run the local harness (new file, not yet created) | `npx tsx scripts/group-loan-advance-ops-local-verify.ts` |
| Full sync against the local pair | `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-spendly READMODEL_SUPABASE_URL=http://127.0.0.1:54321 READMODEL_SUPABASE_SERVICE_ROLE_KEY=<local key> npx tsx scripts/readmodel-sync.ts --mode=full` |
| Count-parity verify against the local pair | same env, `--mode=verify` |
| Stop local Supabase | `cd supabase-readmodel && supabase stop` |
| Stop Firestore emulator | Ctrl+C |

No step here touches `spmsgncjbnbkxvsbpqlu`, the real Firebase project, `GROUP_LOAN_ADVANCE_OPS_ENABLED`, or any deploy/push command.

## Production enablement prerequisites — unchanged

Per `GROUP_LOAN_PHASE_3B_3.md`/`3B_3_VERIFICATION.md`: this migration still needs to be applied to the real `spmsgncjbnbkxvsbpqlu` project (with explicit approval) and pass a count-parity check there before `GROUP_LOAN_ADVANCE_OPS_ENABLED` is ever considered — this phase's local verification is a prerequisite check, not a substitute for that.

---

## 7. Execution report (actual results)

Approved by the user with two extra requirements: inspect Docker/containers first without touching anything unrelated, and clean up only this harness's own records. Executed exactly as below — nothing remote was ever touched, and no `GROUP_LOAN_ADVANCE_OPS_ENABLED` setting was used anywhere (the harness bypasses it entirely via the `enabled` port, as planned in §3.2).

### 7.1 Docker and container check (before touching anything)

| Check | Result |
|---|---|
| Docker daemon | Healthy throughout |
| `video-converter` | Exited (137), pre-existing, untouched before/during/after |
| `iopp-wmp-integration-worker` | Still absent from `docker ps -a` (a carry-over gap from an earlier, unrelated session incident) — **not recreated or touched**, remains the user's own item |

No container was stopped, restarted, deleted, or recreated at any point.

### 7.2 Local stack

```
firebase emulators:start --only firestore --project demo-spendly     # Firestore, port 8080
cd supabase-readmodel && supabase start                               # local Supabase, from its own backup
```

Both came up healthy. The new `20261223000000_readmodel_group_fund_loans.sql` migration applied automatically as part of `supabase start` (same as the 3B.3 verification pass). Confirmed the `supabase status` output's `linked_project` field only identifies which remote project the local CLI workdir is *associated with* for `db push`/`db pull` — every actual URL used (`DB_URL`, `API_URL`, etc.) was `127.0.0.1`; no network call in this phase ever reached `spmsgncjbnbkxvsbpqlu` or any other remote host. The harness itself additionally asserted this at runtime (refusing to start if `READMODEL_SUPABASE_URL` matched `*.supabase.co` or `FIRESTORE_EMULATOR_HOST` wasn't `127.0.0.1`/`localhost`).

### 7.3 The disposable harness

Built `scripts/_tmp_group_loan_3b4_harness.ts` exactly as described in §3.2 — real Firestore Admin SDK (via `FIRESTORE_EMULATOR_HOST`), real `handleGroupLoanAdvanceOp` (the unmodified function), real `createServerPush(serverPushPorts(db))` pointed at the local Supabase REST endpoint. Only `verifyIdToken` was faked (a trivial token check — the Auth emulator was never started, since authentication isn't what this phase verifies) and `enabled: () => true` was injected directly as a port (never an env var, never touching the real gate).

**Two bugs were found and fixed, both in the harness itself, not in production code:**
1. The harness tried to seed state via `.set(data, { merge: true })` for incremental field updates (`"totals.held": 3000`-style dotted keys from `groupFundWritePlanToOps`). Admin SDK's `set({merge:true})` does **not** split dotted string keys into nested paths the way `.update()` does — it created literal sibling fields like `"totals.held"` alongside the original untouched `totals` object, silently corrupting the seeded state. Fixed by using `.update()` for every non-create op, matching exactly what the real app and the real server function both already do.
2. The harness's first parity check compared `JSON.stringify` of the two sides directly, which is order-sensitive; Postgres JSONB and Firestore don't preserve key order the same way, so two structurally-identical objects printed as different strings. Fixed with an order-independent deep-equality comparison (sort keys recursively, then compare) — confirmed by directly reading the live Firestore document via a separate one-off script and manually verifying its `totals` were in fact identical in substance to Supabase's copy before changing the comparator.

Neither bug involved `shared/utils/groupFundWrites.ts`, `shared/utils/groupLoanMath.ts`, `netlify/functions/group-loan-advance-ops.ts`, or any production file — all fixes were confined to the disposable harness, now deleted.

### 7.4 Results — all three operations, real Admin SDK, real dual-write

| Operation | Result |
|---|---|
| `repay_with_advance` (active loan LA) | HTTP 200. `pushReadModel`: pushed=5, failed=0 |
| `reverse_repayment` (targeting the repayment above) | HTTP 200. `pushReadModel`: pushed=5, failed=0 |
| `correct_repayment` (fully-repaid/closed loan LB) | HTTP 200. `pushReadModel`: pushed=7, failed=0 |

All three ran as real Firestore transactions against the emulator (`db.runTransaction`), through the function's own unmodified logic, followed by the function's own unmodified `pushReadModel` (`createServerPush(serverPushPorts(db))`) reaching the local Supabase REST endpoint for real — not a single mock or fake stood in for either side of the dual-write.

### 7.5 Parity: Firestore vs Supabase, including financial totals and schedules

```
loan LA: supabaseRowFound=true totalsMatch=true scheduleMatch=true typedColsMatch=true overall=MATCH
loan LB: supabaseRowFound=true totalsMatch=true scheduleMatch=true typedColsMatch=true overall=MATCH
```

Both loans' `totals` (post repay+reverse for LA — back to `{outstanding:120000, advanced:0, principalRepaid:0, interestPaid:0}`; post-correction for LB) and full 12/1-row `schedule` arrays matched byte-for-byte in substance between the live Firestore document and the Supabase `doc` column's copy — confirming Supabase holds an exact copy, never a recomputation (R4.1, unchanged).

### 7.6 Full sync and count-parity verification

```
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-spendly \
READMODEL_SUPABASE_URL=http://127.0.0.1:54321 READMODEL_SUPABASE_SERVICE_ROLE_KEY=<local key> \
npx tsx scripts/readmodel-sync.ts --mode=full
→ groupFundLoans docs read 2 (and every other table read correctly, 0 unexpected)

FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-spendly \
READMODEL_SUPABASE_URL=http://127.0.0.1:54321 READMODEL_SUPABASE_SERVICE_ROLE_KEY=<local key> \
npx tsx scripts/readmodel-verify.ts
→ groupFundLoans | firestore=2 | model=2 | mismatches=0
→ Firestore reads 71 / budget 1000 · mismatched (user, collection) pairs: 0
```

(Note: `readmodel-sync.ts` has no `--mode=verify` — count-parity is a separate script, `scripts/readmodel-verify.ts`; the plan's §3.3/§6 command table has been corrected here to the one that actually exists.)

### 7.7 Firestore stays authoritative — confirmed live, not just by inspection

- The Supabase `doc` column's `totals`/`schedule` were direct copies of Firestore's (§7.5) — no SQL in the migration computed or re-derived either.
- The three operations' financial outcomes (principal/interest split, advance bookkeeping, reversal, correction) were produced entirely by the existing, unmodified builders (`planGroupLoanAdvanceOp` → `buildLoanRepayment`/`buildReversal`/`buildLoanRepaymentCorrection` under the hood) — nothing in this phase recalculated a number independently.

### 7.8 Cleanup — confirmed, scoped only to this harness's own records

1. Firestore: deleted all subcollection documents and the user document for every `test-3b4-*` uid this session created (5 total across retry attempts while debugging the two harness bugs, plus the one final clean run) — **17 docs** for the last run alone, confirmed `0` `test-3b4-*` users remain afterward (`users` collection listed empty of test prefixes).
2. Supabase: ran the **production `readmodel_purge_user` RPC** — the same function real account deletion uses — for every `test-3b4-*` uid (157 rows on the final purge, including the `sync_status`/`sync_checkpoints` bookkeeping rows the `--mode=full` sync run itself created). Confirmed via direct count queries: `group_fund_loans`/`group_fund_events`/`group_funds` all return `0` rows for any `test-3b4-%` uid afterward.
3. Deleted `scripts/_tmp_group_loan_3b4_harness.ts` — confirmed via `git status` that it was never tracked or staged; nothing of it remains in the repo.
4. Stopped both local services: `supabase stop` (its own clean shutdown, backed up as before) and the two specific emulator processes (`firebase.js emulators:start`, the `cloud-firestore-emulator` JVM) — **identified by their exact command lines first**, confirming they were the ones this session started, before stopping them. No other process was touched.
5. Final Docker check: daemon healthy, only `video-converter` (pre-existing, already exited) remains in `docker ps -a`.

**No real Firestore project, no real Supabase project, and no unrelated container or process was touched at any point in this phase.**

### 7.9 TypeScript and test suite — rechecked after harness removal

| Check | Result |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | exit 0, no errors |
| Group Loan + read-model allowlist suites (10 files) | 276/276 passed |
| Full repository suite | `npx vitest run` → **693/693 files, 9,624/9,624 tests passed** |

### 7.10 Remaining risks

1. **`iopp-wmp-integration-worker` is still missing** — unrelated to Group Loans, carried over from before this phase; still needs the user's own attention.
2. **No real (remote) Supabase or Firebase project has been touched by this epic yet.** This phase closes out the last purely-local verification gap; the next step that would touch anything real — applying the migration to `spmsgncjbnbkxvsbpqlu` — needs separate, explicit approval, exactly as before.
3. **The 14-consecutive-day zero-difference shadow window** before any production read-switch consideration still has not started and remains out of scope here.
4. This phase's local verification used synthetic fund/loan documents constructed directly (not through the full client UI flow, since none exists yet) — a faithful stand-in for the trusted backend's own write path (which is exactly what's being verified), but not a test of the client-side `commitMutations` outbox path for ordinary (non-advance) Group Loan writes, which remains covered by its own existing unit tests only.

**Stopping here, as instructed. Waiting for review.**
