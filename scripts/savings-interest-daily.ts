/**
 * SPENDLY-801 — daily interest credit for eligible savings bank accounts.
 * Every account with `interestEnabled: true` whose catalog type is
 * `savings_account`/`salary_account` gets one `accountEntries` credit
 * (`source: "interest_credit"`) per day since it was last credited, computed
 * from the account's own trusted, materialized `currentBalance` (see
 * scripts/lib/savingsInterestDailyCore.ts for the full design rationale and
 * the documented backfill trade-off).
 *
 *   npx tsx scripts/savings-interest-daily.ts --dry-run
 *   npx tsx scripts/savings-interest-daily.ts
 *
 * Credentials: SAVINGS_INTEREST_FIREBASE_SERVICE_ACCOUNT or
 * FIREBASE_SERVICE_ACCOUNT (JSON). FIRESTORE_EMULATOR_HOST uses the emulator.
 * Read model push: READMODEL_SUPABASE_URL is read by serverPushPorts itself;
 * this job only needs Firestore credentials to run. Budget:
 * SAVINGS_INTEREST_MAX_READS_PER_RUN (default 3000 — accounts + accountTypes
 * per user, vs. FD's single collection).
 *
 * Disabled by default: ships with no `SAVINGS_INTEREST_DAILY_ENABLED` GitHub
 * Actions variable set. See .github/workflows/savings-interest-daily.yml.
 */

import { applicationDefault, cert, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

import type { Account, AccountType } from "../shared/types/expense";
import { createServerPush } from "../netlify/functions/_readmodelServerPush";
import { serverPushPorts } from "../netlify/functions/readmodel-push";
import { finishJobSummary, jobReadBudget, summaryAnnotations, type JobDb } from "./lib/dailyJobCore";
import { todayIst } from "./lib/fdInterestDailyCore";
import {
  runSavingsInterestDaily,
  type SavingsDailyPorts,
} from "./lib/savingsInterestDailyCore";

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const now = new Date();
  const today = todayIst(now);
  const raw = process.env.SAVINGS_INTEREST_FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT;
  const app = process.env.FIRESTORE_EMULATOR_HOST
    ? initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-spendly" })
    : initializeApp({ credential: raw ? cert(JSON.parse(raw)) : applicationDefault() });
  const db = getFirestore(app);
  const log = (line: string) => console.log(line);

  const budget = jobReadBudget(positive(process.env.SAVINGS_INTEREST_MAX_READS_PER_RUN, 3000));
  const charge = (n: number) => budget.add(Math.max(1, n));
  const push = dryRun ? null : createServerPush(serverPushPorts(db, log));

  const ports: SavingsDailyPorts = {
    async listOwners() {
      const snap = await db.collectionGroup("accounts").get();
      charge(snap.size);
      const owners = new Set<string>();
      for (const d of snap.docs) {
        if (d.ref.parent.parent?.parent.id === "users") owners.add(d.ref.parent.parent.id);
      }
      return [...owners];
    },
    async load(uid) {
      const accountsSnap = await db.collection(`users/${uid}/accounts`).get();
      charge(accountsSnap.size);
      const typesSnap = await db.collection(`users/${uid}/accountTypes`).get();
      charge(typesSnap.size);
      const accountTypeNameById: Record<string, string> = {};
      for (const d of typesSnap.docs) {
        accountTypeNameById[d.id] = (d.data() as AccountType).name ?? "";
      }
      return {
        accounts: accountsSnap.docs.map((d) => ({ id: d.id, data: d.data() as Account })),
        accountTypeNameById,
      };
    },
    db: db as unknown as JobDb,
    stamp: () => FieldValue.serverTimestamp(),
  };

  const summary = await runSavingsInterestDaily({ ports, today, dryRun, budget, push, log });
  finishJobSummary(summary, budget, push ? await push.flush() : null);
  console.log(JSON.stringify(summary, null, 2));
  for (const line of summaryAnnotations(summary)) console.log(line);
  if (summary.writes.failed > 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  });
}
