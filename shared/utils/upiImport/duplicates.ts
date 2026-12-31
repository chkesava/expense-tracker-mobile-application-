/**
 * SPENDLY-808: duplicate detection for an imported UPI transaction.
 *
 * Two strengths:
 * - **hard**: the same UPI reference id already sits on a saved expense or
 *   income. One reference means one payment, so the save is blocked unless
 *   the user explicitly overrides.
 * - **soft**: same amount, same date, and (when both are known) the same
 *   counterparty, but no reference to compare. Legitimate payments can look
 *   like this (two ₹50 teas in a day), so it is a warning, not a block.
 *
 * The hard check must run against Firestore at save time (read-model rule
 * R4.3a: a writer verifies on the source of truth); `lib/upiImportDuplicates`
 * does that query. The soft check runs over the loaded ledger window.
 */

import type { Expense, Income } from "../../types/expense";
import { normalizeMerchantText } from "../merchantNormalize";
import type { ImportedTransaction } from "./types";

export type DuplicateKind = "expense" | "income";

export interface DuplicateMatch {
  strength: "hard" | "soft";
  kind: DuplicateKind;
  id: string;
  amount: number;
  date: string;
  /** The saved row's note (expense) or source (income), for the warning. */
  label: string;
  referenceId: string | null;
}

export type ProvenanceRow = Pick<Expense, "id" | "amount" | "date" | "note" | "deletedAt"> & {
  upiReferenceId?: string;
  source?: string;
};

export function normalizeReferenceId(value: string | null | undefined): string | null {
  if (!value) return null;
  const token = value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return token.length >= 8 ? token : null;
}

function rowLabel(row: ProvenanceRow, kind: DuplicateKind): string {
  return (kind === "income" ? row.source : row.note) || "";
}

/** Rows (from any store) that carry the same reference id. Soft-deleted rows do not count. */
export function hardDuplicates(
  tx: Pick<ImportedTransaction, "referenceId">,
  rows: { expenses: ProvenanceRow[]; incomes: ProvenanceRow[] },
): DuplicateMatch[] {
  const wanted = normalizeReferenceId(tx.referenceId);
  if (!wanted) return [];
  const out: DuplicateMatch[] = [];
  const scan = (list: ProvenanceRow[], kind: DuplicateKind) => {
    for (const row of list) {
      if (!row.id || row.deletedAt) continue;
      if (normalizeReferenceId(row.upiReferenceId) !== wanted) continue;
      out.push({ strength: "hard", kind, id: row.id, amount: row.amount, date: row.date, label: rowLabel(row, kind), referenceId: wanted });
    }
  };
  scan(rows.expenses, "expense");
  scan(rows.incomes, "income");
  return out;
}

function sameCounterparty(importedName: string | null, label: string): boolean {
  if (!importedName || !label) return true; // unknown on either side: don't rule it out
  const a = normalizeMerchantText(importedName).normalized;
  const b = normalizeMerchantText(label).normalized;
  if (!a || !b) return true;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/**
 * Same amount and date in the loaded ledger, direction-aware. A row that is
 * already a hard duplicate is not repeated here.
 */
export function softDuplicates(
  tx: Pick<ImportedTransaction, "amount" | "date" | "direction" | "merchantName" | "referenceId">,
  ledger: { expenses: Array<Pick<Expense, "id" | "amount" | "date" | "note" | "deletedAt"> & { upiReferenceId?: string }>; incomes: Array<Pick<Income, "id" | "amount" | "date" | "source" | "note" | "deletedAt"> & { upiReferenceId?: string }> },
): DuplicateMatch[] {
  if (tx.amount === null || !tx.date) return [];
  const wanted = normalizeReferenceId(tx.referenceId);
  const out: DuplicateMatch[] = [];
  const consider = (rows: ProvenanceRow[], kind: DuplicateKind) => {
    for (const row of rows) {
      if (!row.id || row.deletedAt) continue;
      if (row.amount !== tx.amount || row.date !== tx.date) continue;
      const rowRef = normalizeReferenceId(row.upiReferenceId);
      if (wanted && rowRef === wanted) continue; // already hard
      if (wanted && rowRef && rowRef !== wanted) continue; // a different payment with its own reference
      const label = kind === "income" ? row.note || row.source || "" : row.note || "";
      if (!sameCounterparty(tx.merchantName, label)) continue;
      out.push({ strength: "soft", kind, id: row.id, amount: row.amount, date: row.date, label: rowLabel(row, kind), referenceId: rowRef });
    }
  };
  if (tx.direction !== "income") consider(ledger.expenses, "expense");
  if (tx.direction !== "expense") consider(ledger.incomes as ProvenanceRow[], "income");
  return out;
}

export function hasHardDuplicate(matches: DuplicateMatch[]): boolean {
  return matches.some((m) => m.strength === "hard");
}
