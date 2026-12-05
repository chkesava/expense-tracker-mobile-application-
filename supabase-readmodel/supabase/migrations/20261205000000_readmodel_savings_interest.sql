-- SPENDLY-801: daily interest crediting settings for eligible savings bank
-- accounts (savings_account / salary_account catalog types only).
--
-- Additive only: four new nullable columns on the existing `accounts` table.
-- No new table, so `accounts` already appears in every synced-table list
-- (readmodel_sync_table_ok, readmodel_client_table_ok, readmodel_purge_user,
-- readmodel_live_counts, v_data_quality) -- nothing to restate here.
--
-- The daily credit itself is NOT a new table either: it's a normal
-- `account_entries` row with `source = 'interest_credit'`, a value that
-- column already accepts as plain `text` (no check constraint exists on
-- `account_entries.source`). Server-only/append-only enforcement for that
-- source lives at the Firestore rules layer (see firestore.rules), the same
-- place the pre-existing `group_fund_*` sources are enforced -- confirmed no
-- check constraint needs widening here.

alter table public.accounts add column if not exists interest_enabled boolean;
alter table public.accounts add column if not exists annual_interest_rate numeric(24,8);
alter table public.accounts add column if not exists interest_effective_start_date date;
alter table public.accounts add column if not exists last_interest_credited_date date;
