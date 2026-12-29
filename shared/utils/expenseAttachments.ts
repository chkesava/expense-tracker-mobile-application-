/**
 * SPENDLY-803 — expense receipt photo rules, pure.
 *
 * Photos live in the private `spendly-files` bucket (Supabase Storage) at
 * `users/{uid}/expenses/{expenseId}/{attachmentId}/receipt.jpg`, reachable only
 * through the `spendly-files` Edge Function, which proves ownership by reading
 * the expense document as the caller. The expense stores only metadata
 * (`attachments`), validated again by firestore.rules.
 *
 * Limits (documented in docs/SPENDLY-803-expense-photo-attachments.md):
 * at most 5 photos per expense; each normalised to JPEG, longest edge 1600 px,
 * quality 0.8, at most 10 MB after compressing — the SPENDLY-614 goal image
 * pipeline (`goalImage.ts`), reused rather than copied.
 */

import type { ExpenseAttachment } from "../types/expense";

export const EXPENSE_ATTACHMENT_MAX = 5;
export const EXPENSE_ATTACHMENT_FILE = "receipt.jpg";
/** Mirrors the bucket, the Edge Function and firestore.rules. */
export const EXPENSE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const DIMENSION_MAX = 10000;

/** An id safe to use as a storage path segment, from any generated id. */
export function safeAttachmentId(raw: string, fallback: () => string = () => `${Date.now()}`): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  return cleaned || fallback();
}

/** Storage path; every segment must be safe (the Edge Function re-checks). */
export function expenseAttachmentPath(uid: string, expenseId: string, attachmentId: string): string {
  for (const s of [uid, expenseId, attachmentId]) {
    if (!SAFE_SEGMENT.test(s)) throw new Error("Unsafe expense attachment path segment");
  }
  return `users/${uid}/expenses/${expenseId}/${attachmentId}/${EXPENSE_ATTACHMENT_FILE}`;
}

/** True when `path` is this user's photo for this expense (what rules also check). */
export function isOwnExpenseAttachmentPath(path: string, uid: string, expenseId: string): boolean {
  const prefix = `users/${uid}/expenses/${expenseId}/`;
  if (!path.startsWith(prefix)) return false;
  return /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._-]{1,80}$/.test(path.slice(prefix.length));
}

export function expenseAttachmentMeta(
  id: string,
  path: string,
  prepared: { sizeBytes: number; width: number; height: number },
  nowMs: number
): ExpenseAttachment {
  return {
    id,
    path,
    mimeType: "image/jpeg",
    sizeBytes: prepared.sizeBytes,
    width: prepared.width,
    height: prepared.height,
    uploadedAtMs: nowMs,
  };
}

function isAttachment(value: unknown): value is ExpenseAttachment {
  if (!value || typeof value !== "object") return false;
  const a = value as Record<string, unknown>;
  const dim = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= DIMENSION_MAX;
  return (
    typeof a.id === "string" &&
    SAFE_SEGMENT.test(a.id) &&
    typeof a.path === "string" &&
    a.mimeType === "image/jpeg" &&
    Number.isInteger(a.sizeBytes) &&
    (a.sizeBytes as number) > 0 &&
    (a.sizeBytes as number) <= EXPENSE_ATTACHMENT_MAX_BYTES &&
    dim(a.width) &&
    dim(a.height) &&
    typeof a.uploadedAtMs === "number"
  );
}

/**
 * The attachments on a stored expense, whatever shape arrived (Firestore or
 * the read-model `doc`). Malformed entries are dropped, duplicates collapse to
 * the first, and the list is capped — so the form never shows or re-saves junk.
 */
export function normalizeExpenseAttachments(raw: unknown): ExpenseAttachment[] {
  if (!Array.isArray(raw)) return [];
  return mergeExpenseAttachments(raw.filter(isAttachment), []);
}

/**
 * `base` followed by `added`, one entry per id (the first wins) and at most
 * {@link EXPENSE_ATTACHMENT_MAX}. A retried upload reuses its id, so it can
 * never put a second reference to the same photo on the expense.
 */
export function mergeExpenseAttachments(
  base: readonly ExpenseAttachment[],
  added: readonly ExpenseAttachment[]
): ExpenseAttachment[] {
  const seen = new Set<string>();
  const out: ExpenseAttachment[] = [];
  for (const a of [...base, ...added]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(a);
    if (out.length >= EXPENSE_ATTACHMENT_MAX) break;
  }
  return out;
}

/**
 * What an edit saves: the saved photos the user kept, then the new uploads;
 * and which stored objects to delete once that save has succeeded.
 */
export function planExpenseAttachmentSave(input: {
  saved: readonly ExpenseAttachment[];
  removedIds: readonly string[];
  uploaded: readonly ExpenseAttachment[];
}): { next: ExpenseAttachment[]; deletePaths: string[] } {
  const removed = new Set(input.removedIds);
  const kept = input.saved.filter((a) => !removed.has(a.id));
  const next = mergeExpenseAttachments(kept, input.uploaded);
  const nextPaths = new Set(next.map((a) => a.path));
  const deletePaths = input.saved
    .filter((a) => removed.has(a.id) && !nextPaths.has(a.path))
    .map((a) => a.path);
  return { next, deletePaths };
}

/** How many more photos fit, counting kept saved photos and new drafts. */
export function remainingAttachmentSlots(keptSaved: number, drafts: number): number {
  return Math.max(0, EXPENSE_ATTACHMENT_MAX - keptSaved - drafts);
}
