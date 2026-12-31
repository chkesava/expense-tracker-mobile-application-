/**
 * SPENDLY-808: the save-time duplicate check for a "Share to Spendly" import.
 *
 * Read-model rule R4.3a: a writer that decides from what it read verifies on
 * Firestore, the source of truth, never on the Supabase copy. Two small
 * equality queries (expenses, incomes) on `upiReferenceId` cost at most a
 * couple of reads per import and need no composite index.
 */

import { collection, getDocs, limit, query, where } from "@/lib/firestore";
import { getFirestoreDb } from "@/lib/firebase";
import { hardDuplicates, normalizeReferenceId, type DuplicateMatch, type ProvenanceRow } from "@/shared/utils/upiImport/duplicates";

const LOOKUP_LIMIT = 5;

function rowsFrom(docs: Array<{ id: string; data: () => Record<string, unknown> }>): ProvenanceRow[] {
  return docs.map((snap) => {
    const data = snap.data();
    return {
      id: snap.id,
      amount: typeof data.amount === "number" ? data.amount : Number(data.amount) || 0,
      date: typeof data.date === "string" ? data.date : "",
      note: typeof data.note === "string" ? data.note : "",
      source: typeof data.source === "string" ? data.source : undefined,
      upiReferenceId: typeof data.upiReferenceId === "string" ? data.upiReferenceId : undefined,
      deletedAt: typeof data.deletedAt === "string" ? data.deletedAt : undefined,
    };
  });
}

/**
 * Rows already saved with this UPI reference. Empty when there is no
 * reference to check. Throws on a Firestore failure so the caller can decide
 * (offline: the outbox saves later, but the check could not run).
 */
export async function findSavedByUpiReference(uid: string, referenceId: string | null): Promise<DuplicateMatch[]> {
  const wanted = normalizeReferenceId(referenceId);
  if (!wanted) return [];
  const db = getFirestoreDb();
  if (!db) throw new Error("Firestore is not ready.");

  const lookup = async (name: "expenses" | "incomes") => {
    const snap = await getDocs(query(collection(db, "users", uid, name), where("upiReferenceId", "==", wanted), limit(LOOKUP_LIMIT)));
    return rowsFrom(snap.docs);
  };
  const [expenses, incomes] = await Promise.all([lookup("expenses"), lookup("incomes")]);
  return hardDuplicates({ referenceId: wanted }, { expenses, incomes });
}
