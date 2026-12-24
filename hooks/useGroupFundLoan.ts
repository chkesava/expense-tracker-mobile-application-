import { useEffect, useState } from "react";
import { doc, onSnapshot } from "@/lib/firestore";

import { getFirestoreDb } from "@/lib/firebase";
import { snapshotErrorHandler } from "@/lib/firestoreErrors";
import { forgetSnapshotPath } from "@/lib/firestoreReadDebug";
import { useLoadFailure } from "@/hooks/useLoadFailure";
import { useAuth } from "@/providers/AuthProvider";
import type { GroupLoan } from "@/shared/types/groupFundLoan";

/**
 * Group Loan Phase 4E: one loan document, for display. Firestore only — this
 * collection has no read-model switch wired yet (unlike `useGroupFunds`,
 * which reads through `useReadModelSource`), so this is the authoritative
 * source directly, exactly as the brief asks ("load the authoritative loan
 * data from Firestore using existing store patterns"). A single small
 * document (schedule and allocations embedded, same shape `loadGroupFundLoan`
 * already reads for writers), so one listener costs one document read, not a
 * query.
 *
 * R4.3a note: this is a read-only display hook. A write still loads the loan
 * fresh via `loadGroupFundLoan` first (`hooks/useGroupFundActions.ts`'s
 * `runLoan`), never from what this hook has rendered.
 */
export function useGroupFundLoan(loanId: string | undefined) {
  const { user } = useAuth();
  const uid = user?.uid;
  const [loan, setLoan] = useState<GroupLoan | null>(null);
  const [loading, setLoading] = useState(true);
  const { error, setError, retry, attempt } = useLoadFailure();

  useEffect(() => {
    const db = getFirestoreDb();
    if (!uid || !loanId || !db) {
      setLoan(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const path = `users/${uid}/groupFundLoans/${loanId}`;
    const unsubscribe = onSnapshot(
      doc(db, "users", uid, "groupFundLoans", loanId),
      (snap) => {
        setLoan(snap.exists() ? ({ ...(snap.data() as Omit<GroupLoan, "id">), id: snap.id }) : null);
        setError(null);
        setLoading(false);
      },
      snapshotErrorHandler(
        "snapshot.groupFundLoan",
        (failure) => {
          setError(failure);
          setLoading(false);
        },
        "Couldn't load this loan."
      )
    );
    return () => {
      forgetSnapshotPath(path);
      unsubscribe();
    };
  }, [uid, loanId, attempt, setError]);

  return { loan, loading, error, retry };
}
