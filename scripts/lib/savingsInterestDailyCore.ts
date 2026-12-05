/**
 * SPENDLY-801 — daily interest credit for eligible savings bank accounts.
 *
 * Unlike an FD (`fdInterestDailyCore.ts`), a bank account's balance is not
 * self-contained — it moves via expenses, incomes, transfers, bill payments
 * and more, replayed by `computeBankBalance`. Rather than invent a second,
 * read-heavy ledger-replay path here, this job uses the account's own
 * trusted, already-materialized `currentBalance` (kept correct by
 * `rebuildFinancialSummaries`), gated on `storedBalanceTrusted()`. The
 * accepted trade-off: on backfill (missed days), every missed day is
 * credited using TODAY's balance, not a reconstructed historical balance for
 * that day — documented here and asserted by name in the test suite.
 *
 * Day-count convention is a fixed 365-day basis, matching FD's own
 * (`shared/utils/investmentInterest.ts`'s `PERIODS_PER_YEAR.daily`), not
 * leap-year adjusted: `dailyRate = annualRate / 100 / 365`.
 *
 * The credit is posted as a normal `accountEntries` row (`source:
 * "interest_credit"`, server-only and append-only per `firestore.rules`),
 * with a deterministic doc id (`interest_{accountId}_{date}`) written via
 * `set`+`merge` — the same idempotency guarantee FD gets from a date-keyed
 * doc id, just inside the shared collection instead of a dedicated one.
 * Because `computeBankBalance`'s manual-adjustments term already sums every
 * `accountEntries` row into the balance, tomorrow's materialized
 * `currentBalance` (after the next `rebuildFinancialSummaries` pass — the
 * existing mechanism, triggered the same way any other `accountEntries`
 * write already triggers it) includes today's credit: compounding falls out
 * of the existing ledger + rebuild pipeline, with no exponential formula
 * needed here.
 */

import type { Account } from "../../shared/types/expense";
import type { AccountTypeCatalogId } from "../../shared/data/accountTypeCatalog";
import { matchCatalogEntry } from "../../shared/data/accountTypeCatalog";
import { storedBalanceTrusted } from "../../shared/utils/accountBalance";
import { INTEREST_CREDIT_SOURCE } from "../../shared/utils/accountEntrySources";
import { roundMoney } from "../../shared/utils/money";
import { daysBetweenDateKeys, shiftDateKey } from "../../shared/utils/dates";
import {
  applyJobWrites,
  bump,
  newJobSummary,
  recordApply,
  type DailyJobSummary,
  type JobDb,
  type JobPush,
  type JobWrite,
} from "./dailyJobCore";
import type { ReadBudget } from "./pushRunCore";

export type SavingsAccountRow = { id: string; data: Account };

export type SavingsDailyPorts = {
  /** Every user with at least one account. */
  listOwners(): Promise<string[]>;
  /** The user's accounts and account-type names, with Firestore ids. */
  load(uid: string): Promise<{
    accounts: SavingsAccountRow[];
    accountTypeNameById: Record<string, string>;
  }>;
  db: JobDb;
  stamp: () => unknown;
};

const ELIGIBLE_CATALOG_IDS: readonly AccountTypeCatalogId[] = [
  "savings_account",
  "salary_account",
];

/** Fixed 365-day basis, matching FD — not leap-year adjusted. A documented, tested invariant. */
export function dailyRate(annualInterestRatePercent: number): number {
  return annualInterestRatePercent / 100 / 365;
}

export function eligible(account: Account, catalogId: AccountTypeCatalogId): boolean {
  return (
    ELIGIBLE_CATALOG_IDS.includes(catalogId) &&
    account.interestEnabled === true &&
    typeof account.annualInterestRate === "number" &&
    account.annualInterestRate > 0 &&
    typeof account.interestEffectiveStartDate === "string" &&
    account.interestEffectiveStartDate.length > 0
  );
}

/** Same cap/rationale as FD: recovers every missed day instead of one lump sum, bounded per account. */
const MAX_BACKFILL_DAYS = 60;

function interestEntryPath(uid: string, accountId: string, date: string): string {
  return `users/${uid}/accountEntries/interest_${accountId}_${date}`;
}

/**
 * What today's run would write for one user: one `accountEntries` credit per
 * day a savings account grew since it was last credited (capped — see
 * `MAX_BACKFILL_DAYS`), and one `lastInterestCreditedDate` update per
 * account. Pure — no Firestore/env imports — so every rule here is provable
 * in Vitest.
 */
export function planSavingsInterestWrites(
  uid: string,
  accounts: SavingsAccountRow[],
  accountTypeNameById: Record<string, string>,
  today: string
): { writes: JobWrite[]; credited: number } {
  const writes: JobWrite[] = [];
  let credited = 0;

  for (const { id, data: account } of accounts) {
    const typeName = accountTypeNameById[account.typeId] ?? "";
    const catalogId = matchCatalogEntry(typeName).id;
    if (!eligible(account, catalogId)) continue;

    const startDate = account.interestEffectiveStartDate as string;
    if (today < startDate) continue;
    if (!storedBalanceTrusted(account, false)) continue;

    const lastCredited =
      account.lastInterestCreditedDate && account.lastInterestCreditedDate >= startDate
        ? account.lastInterestCreditedDate
        : startDate;
    const daysBehind = daysBetweenDateKeys(lastCredited, today);
    if (daysBehind <= 0) continue;

    const firstMissedDate = shiftDateKey(
      lastCredited,
      Math.max(1, daysBehind - MAX_BACKFILL_DAYS + 1)
    );

    const rate = dailyRate(account.annualInterestRate as number);
    const balance = account.currentBalance ?? 0;
    const amount = roundMoney(balance * rate);

    let date = firstMissedDate;
    let lastWrittenDate: string | null = null;
    while (date <= today) {
      if (amount > 0) {
        writes.push({
          kind: "set",
          path: interestEntryPath(uid, id, date),
          data: {
            accountId: id,
            amount,
            direction: "credit",
            date,
            source: INTEREST_CREDIT_SOURCE,
            note: "Interest credit",
          },
          merge: true,
          stampCreatedAt: true,
        });
        lastWrittenDate = date;
      }
      date = shiftDateKey(date, 1);
    }

    if (lastWrittenDate) {
      writes.push({
        kind: "update",
        path: `users/${uid}/accounts/${id}`,
        data: { lastInterestCreditedDate: lastWrittenDate },
      });
      credited += 1;
    }
  }

  return { writes, credited };
}

export async function runSavingsInterestDaily(opts: {
  ports: SavingsDailyPorts;
  today: string;
  dryRun: boolean;
  budget: ReadBudget;
  push: JobPush | null;
  log: (line: string) => void;
}): Promise<DailyJobSummary> {
  const summary = newJobSummary("savings-interest-daily", opts.dryRun);
  const owners = await opts.ports.listOwners();
  for (const uid of owners) {
    if (opts.budget.exhausted()) break;
    summary.usersSeen += 1;
    const { accounts, accountTypeNameById } = await opts.ports.load(uid);
    const plan = planSavingsInterestWrites(uid, accounts, accountTypeNameById, opts.today);
    if (!plan.writes.length) continue;
    const result = await applyJobWrites({
      db: opts.ports.db,
      uid,
      writes: plan.writes,
      dryRun: opts.dryRun,
      stamp: opts.ports.stamp,
      push: opts.push,
      log: opts.log,
    });
    recordApply(summary, result, "savings interest user");
    if (result.status === "written" || result.status === "dry-run") {
      bump(summary, "accountsCredited", plan.credited);
    }
    if (result.status === "conflict") bump(summary, "conflicts");
  }
  return summary;
}
