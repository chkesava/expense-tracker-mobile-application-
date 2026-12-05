# SPENDLY-801: Daily interest credits for savings accounts

**State:** built on `feature/SPENDLY-801-savings-interest-credits`. Nothing is deployed and nothing runs until the go-live steps below.

## What it does

A user can turn on daily interest crediting for an eligible savings bank account (catalog type `savings_account` or `salary_account`), set an annual rate and an effective start date, and a server-side daily job posts each day's interest as a normal `accountEntries` row (`source: "interest_credit"`) — no new collection, no parallel ledger.

**Key design decision — the eligible balance.** FD's job (`fdInterestDailyCore.ts`) diffs `computeInterestValuation(today)` vs `computeInterestValuation(yesterday)` because an `Investment`'s principal only changes via the job's own postings. A bank account's balance is not self-contained — it moves via expenses, incomes, transfers, bills, borrowings, etc. Rather than add a second, read-heavy ledger-replay path, this job uses the account's own trusted, already-materialized `currentBalance` (kept correct by `rebuildFinancialSummaries`), gated on `storedBalanceTrusted()`. **Accepted trade-off:** on backfill (missed days), every missed day is credited using *today's* balance, not a reconstructed historical balance for that day. This is a deliberate simplification, not an oversight — it keeps the job's read shape cheap (no change to the shared daily-job read-budget framework, SPENDLY-800, out of scope) and is explicitly documented and tested (`savingsInterestDailyCore.test.ts`: "backfills every missed day ... using TODAY's balance for each one (not a historical replay)").

**Compounding is automatic, not formulaic.** The credit is posted as an ordinary `AccountEntry`; `computeBankBalance`'s `manualAdjustments` term already sums every entry into the balance with no source filter. Tomorrow's materialized `currentBalance` (after the next `rebuildFinancialSummaries` pass — the existing mechanism, triggered the same way any other `accountEntries` write already triggers it) includes today's credit. No exponential formula is needed here; day-count is a flat `dailyRate = annualRate / 100 / 365` (fixed 365, matching FD's own convention, not leap-year adjusted — asserted by name in the test suite).

### Core (`scripts/lib/savingsInterestDailyCore.ts`)
- **Eligibility:** catalog id (`shared/data/accountTypeCatalog.ts`) is `savings_account`/`salary_account`, `interestEnabled === true`, a numeric rate `> 0`, a non-empty effective start date, and a trusted (`storedBalanceTrusted`) balance.
- **Idempotency:** a deterministic doc id, `interest_{accountId}_{date}`, inside the existing `users/{uid}/accountEntries` collection — written via `set`+`merge`, the same guarantee FD gets from a date-keyed doc id, just in the shared collection instead of a dedicated one.
- **Backfill:** walks every missed day from `max(lastInterestCreditedDate, interestEffectiveStartDate)` to today, capped at `MAX_BACKFILL_DAYS = 60` (same cap/rationale as FD), using one constant amount per account per run (see the balance-source decision above).
- **Zero handling:** zero/negative/non-numeric rate, zero balance, ineligible catalog type, or an untrusted balance → no credit, no document written (no `$0` rows).
- Reuses `scripts/lib/dailyJobCore.ts` (`applyJobWrites`, `jobReadBudget`, `DailyJobSummary`) as-is — no new job framework.

### CLI (`scripts/savings-interest-daily.ts`)
- `--dry-run` flag; `SAVINGS_INTEREST_FIREBASE_SERVICE_ACCOUNT` (falls back to `FIREBASE_SERVICE_ACCOUNT`); `SAVINGS_INTEREST_MAX_READS_PER_RUN` (default 3000).
- `listOwners()` via `collectionGroup("accounts")` — already used by `bill-daily.ts`, `housekeeping-daily.ts` and `snapshot-daily.ts`, so no new Firestore index is needed.
- `load(uid)` reads `users/{uid}/accounts` + `accountTypes`, builds `accountTypeNameById` for the catalog-id eligibility check.

### Triggers
- `.github/workflows/savings-interest-daily.yml` mirrors `fd-interest-daily.yml`: `workflow_dispatch`-only, `dry_run`/`trigger` inputs, gated by `vars.SAVINGS_INTEREST_DAILY_ENABLED` for a `cron`-tagged dispatch (a manual dispatch always runs, dry run by default). **Ships with the variable unset.**
- `cloudflare/push-trigger/trigger.ts`'s `DAILY_WORKFLOWS` now includes `savings-interest-daily.yml` — inert until the GH Actions variable above is set.

### Firestore rules
- `accountEntries` block (`firestore.rules`): a new carve-out alongside the existing `group_fund_*` one — `source == 'interest_credit'` is denied on `create`/`update`/`delete` for every client, owner included; the Admin SDK bypasses rules to write it.
- `accountWellFormed`: bounded/type checks added for `annualInterestRate` (non-negative), `interestEffectiveStartDate` (ymd), `interestEnabled` (bool). `lastInterestCreditedDate` is left unguarded, matching the FD bookmark-field precedent.

### Read model (Supabase)
- `shared/utils/readModel/mapping.ts`: `accounts` TableSpec gains `interest_enabled`, `annual_interest_rate`, `interest_effective_start_date`, `last_interest_credited_date`. `account_entries` needs **no change** — `source` is already a generic `text` column with no check constraint.
- Migration `supabase-readmodel/supabase/migrations/20261205000000_readmodel_savings_interest.sql`: four additive `alter table ... add column if not exists` statements on `accounts`. No new table, so `accounts`/`account_entries` already appear in every synced-table list (`readmodel_sync_table_ok`, `readmodel_client_table_ok`, `readmodel_purge_user`, `readmodel_live_counts`, `v_data_quality`) — nothing to restate.
- **`rm_client_apply` conclusion:** it validates table-level allowlist and generic row shape only, with no per-row semantic check — it cannot reject a forged `interest_credit` row by source value. Firestore rules are the sole enforcement point, the same pre-existing exposure as `group_fund_*` sources. Accepted because money math never reads from the Supabase copy (R4.3a) — a forged row is a display-only risk if `accountEntries` is ever read in `supabase` mode for a user, not a balance risk. Flagged here as a residual, pre-existing gap, not something this story closes.

### UI
- `components/accounts/EditAccountModal.tsx`: a gated "Interest Settings" section (toggle, rate input, effective-date field), shown only when the account's catalog type is eligible; the three fields are entirely omitted from the save payload when the account isn't eligible, so a type change never silently enables interest. Helper text states this is an estimate, never a bank-confirmed rate.
- `shared/utils/accountBalance.ts` (`buildAccountActivities`): an `interest_credit`-sourced entry gets `isInterestCredit: true`, a default note "Interest credit", and is excluded from `isManualEntry`.
- `shared/utils/activityDisplay.ts` (`activitySubtypeLabel`): labels an interest credit "Interest credit", checked before the generic "Adjustment" label.
- `shared/utils/accountActivityFilters.ts`: a new `AccountActivitySpecialKind` ("interest"), classified via `classifyActivitySpecials`; stays kind `"other"` (not swept into `isTransferLike` or income). `components/accounts/AccountActivityFilterModal.tsx` gets a matching "Interest credits" chip.

### Guards and tests
- `scripts/lib/savingsInterestDailyCore.test.ts` (14 tests): eligibility (catalog type, disabled, rate, effective date, untrusted balance), zero-balance no-op, first-day credit ≈ `balance × 0.06/365` (the ticket's own example), fixed-365 day-count invariant, rounding, idempotency/retries, backfill + its 60-day cap, the documented "today's balance for every backfilled day" trade-off, `lastInterestCreditedDate` bookmark.
- `scripts/lib/fdInterestDailyCore.test.ts` (8 tests): unchanged, still green — regression guard that this story didn't touch FD's own logic.
- `firestore/accountEntriesInterestCredit.rules.test.ts` (6 tests): owner read; client create/update/delete of an `interest_credit` row denied; cross-user denied; an ordinary `accountEntries` write still works (regression guard on the shared rule block).
- `shared/utils/accountBalance.test.ts` (+1), `shared/utils/accountActivityFilters.test.ts` (+1), `shared/utils/activityDisplay.test.ts` (+1): entry classification, `isInterestCredit`/`isManualEntry` flags, label text.
- `shared/utils/readModel/mapping.test.ts` (107 tests, incl. the new `accounts` columns matched against the migration).
- `cloudflare/push-trigger/trigger.test.ts` (25 tests, incl. the new workflow + gate-var pair).
- Guards run green, unmodified: `lib/readModelWriteHooks.test.ts`, `netlify/functions/readmodelServerPush.test.ts`, `lib/readModelLocal/providerSwitch.test.ts`, `listenersOff.test.ts`, `scripts/readmodelCrossUserIndexes.test.ts`, `shared/data/accountTypeCatalog.test.ts`.
- Full emulator-backed `npm run test:rules` suite: 42 files, 740 tests, green.

### Verified locally
- `npx vitest run scripts/lib/savingsInterestDailyCore.test.ts scripts/lib/fdInterestDailyCore.test.ts` — 22/22.
- `npx vitest run shared/utils/readModel/mapping.test.ts` — 107/107.
- `npx vitest run shared/utils/accountBalance.test.ts shared/utils/accountActivityFilters.test.ts shared/utils/activityDisplay.test.ts` — 83/83.
- `npx vitest run cloudflare/push-trigger/trigger.test.ts` — 25/25.
- `npm run test:rules` (full emulator suite, all `firestore/*.rules.test.ts`) — 42 files / 740 tests green.
- `npm run typecheck:shared` — clean.
- `npm run typecheck` (`tsc -p tsconfig.json --noEmit`) — clean.
- `npm test` (full vitest suite) — one expected failure on first run: `scripts/readmodelGolden.test.ts` (a committed golden SQL fixture pinned to the mapper's output; regenerated with `npx tsx scripts/readmodel-golden.ts` after the `accounts` TableSpec change, a 1-line additive diff). Full suite green after regenerating.
- No real account, no production Firestore/Supabase write, no GH Actions variable set, during this story.

## Go-live (each step needs its own approval)
1. Apply the Supabase migration `20261205000000_readmodel_savings_interest.sql` (additive-only; dry-run the diff first).
2. Deploy the `firestore.rules` change — confirm `npm run test:rules` is green first.
3. Run `savings-interest-daily.yml` manually with `dry_run: true`; review the Step Summary JSON for at least one real-but-consenting account before trusting it further.
4. Only then, with explicit sign-off, set the repo variable `SAVINGS_INTEREST_DAILY_ENABLED=true` and redeploy the Cloudflare Worker so the daily cron tick actually dispatches it.

No real account should have `interestEnabled` turned on, and the non-dry-run CLI should not run against production Firestore, until step 4 is explicitly approved.
