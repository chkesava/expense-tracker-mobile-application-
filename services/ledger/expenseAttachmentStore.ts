import * as ImagePicker from "expo-image-picker";

import { logWarning } from "@/lib/errors";
import { newId } from "@/lib/id";
import {
  createDocumentSignedUrl,
  removeDocumentObject,
  spendlyFilesProject,
  uploadDocumentObject,
} from "@/services/accounts/spendlyFilesClient";
import { GoalImageError, prepareGoalImage, type PickedImage } from "@/services/goals/goalImageStore";
import type { ExpenseAttachment } from "@/shared/types/expense";
import {
  expenseAttachmentMeta,
  expenseAttachmentPath,
  mergeExpenseAttachments,
  planExpenseAttachmentSave,
  safeAttachmentId,
} from "@/shared/utils/expenseAttachments";
import { GOAL_IMAGE_ISSUE_TEXT, validatePickedImage } from "@/shared/utils/goalImage";

/**
 * Expense receipt photos (SPENDLY-803): pick (gallery or camera), normalise
 * with the SPENDLY-614 goal image pipeline (JPEG, longest edge 1600 px,
 * quality 0.8, 10 MB max), upload through the `spendly-files` Edge Function
 * (private bucket, ownership proven against the expense document), then
 * record the metadata on the expense.
 *
 * The Edge Function proves ownership by reading the expense, so a photo can
 * only upload once the expense exists on the server. That fixes the order:
 *
 *   - Add: save the expense exactly as before, then upload, then write the
 *     photo list alone (`setExpenseAttachments`). A failure leaves the expense
 *     saved and the photo marked for Retry — never a second expense.
 *   - Edit: upload first, then save the edit with the final list in the same
 *     commit, then delete removed objects. If the save fails the new objects
 *     are deleted again, so a failed edit changes nothing.
 *
 * Every photo's id is generated when it is picked and fixes its storage path,
 * so a retry overwrites the same object and merges to the same reference.
 */

export class ExpenseAttachmentError extends Error {}

/** A picked photo, normalised and ready to upload; `id` is fixed for retries. */
export type ExpensePhotoDraft = {
  id: string;
  uri: string;
  sizeBytes: number;
  width: number;
  height: number;
};

export type DraftStatus = "uploading" | "done" | "failed";
export type DraftStatusListener = (id: string, status: DraftStatus, message?: string) => void;

const CAMERA_OFF = "Camera access is off for Spendly. Turn it on in device settings to take a photo.";
const PHOTOS_OFF = "Photo access is off for Spendly. Turn it on in device settings to choose a photo.";

/** False in test builds and when Spendly's Supabase project isn't configured. */
export function expensePhotosAvailable(): boolean {
  return spendlyFilesProject() !== null;
}

/**
 * Ask for the permission only now (the user just tapped the button), then
 * pick. Gallery allows several photos up to `limit`. Returns the usable
 * photos and how many were skipped as unsupported.
 */
export async function pickExpensePhotos(
  source: "library" | "camera",
  limit: number
): Promise<{ photos: PickedImage[]; skipped: number }> {
  if (limit <= 0) return { photos: [], skipped: 0 };
  const permission =
    source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new ExpenseAttachmentError(source === "camera" ? CAMERA_OFF : PHOTOS_OFF);
  }
  const result =
    source === "camera"
      ? await ImagePicker.launchCameraAsync({ quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsMultipleSelection: limit > 1,
          selectionLimit: limit,
          quality: 1,
        });
  if (result.canceled || !result.assets?.length) return { photos: [], skipped: 0 };

  const photos: PickedImage[] = [];
  let firstIssue: string | null = null;
  for (const a of result.assets.slice(0, limit)) {
    const issue = validatePickedImage({ mimeType: a.mimeType, width: a.width, height: a.height });
    if (issue) {
      firstIssue ??= GOAL_IMAGE_ISSUE_TEXT[issue];
      continue;
    }
    photos.push({ uri: a.uri, mimeType: a.mimeType, width: a.width, height: a.height });
  }
  if (photos.length === 0 && firstIssue) throw new ExpenseAttachmentError(firstIssue);
  return { photos, skipped: Math.min(result.assets.length, limit) - photos.length };
}

/** Normalise one picked photo; gives it the id that fixes its storage path. */
export async function prepareExpensePhoto(picked: PickedImage): Promise<ExpensePhotoDraft> {
  try {
    const prepared = await prepareGoalImage(picked);
    return { ...prepared, id: safeAttachmentId(newId()) };
  } catch (error) {
    if (error instanceof GoalImageError) throw new ExpenseAttachmentError(error.message);
    throw error;
  }
}

/**
 * The broker refuses with "permission" when it can't read the expense — for
 * the caller's own new expense that means the save hasn't reached the server
 * yet (offline, or still syncing), so say that instead.
 */
export function uploadFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/permission/i.test(message)) return "The expense hasn't synced yet. Try again once you're online.";
  return message || "Couldn't upload this photo.";
}

async function uploadOne(uid: string, expenseId: string, draft: ExpensePhotoDraft, nowMs: number): Promise<ExpenseAttachment> {
  const path = expenseAttachmentPath(uid, expenseId, draft.id);
  await uploadDocumentObject(path, draft.uri, "image/jpeg", draft.sizeBytes);
  return expenseAttachmentMeta(draft.id, path, draft, nowMs);
}

/** Upload in parallel; each photo succeeds or fails on its own. */
export async function uploadExpensePhotos(input: {
  uid: string;
  expenseId: string;
  drafts: readonly ExpensePhotoDraft[];
  onStatus?: DraftStatusListener;
  nowMs?: number;
}): Promise<{ uploaded: ExpenseAttachment[]; failed: { id: string; message: string }[] }> {
  const nowMs = input.nowMs ?? Date.now();
  const results = await Promise.all(
    input.drafts.map(async (draft) => {
      input.onStatus?.(draft.id, "uploading");
      try {
        const meta = await uploadOne(input.uid, input.expenseId, draft, nowMs);
        return { ok: true as const, meta };
      } catch (error) {
        const message = uploadFailureMessage(error);
        input.onStatus?.(draft.id, "failed", message);
        return { ok: false as const, id: draft.id, message };
      }
    })
  );
  const uploaded: ExpenseAttachment[] = [];
  const failed: { id: string; message: string }[] = [];
  for (const r of results) {
    if (r.ok) uploaded.push(r.meta);
    else failed.push({ id: r.id, message: r.message });
  }
  return { uploaded, failed };
}

export async function deleteExpensePhotosQuietly(paths: readonly string[], scope: string): Promise<void> {
  await Promise.all(
    paths.map(async (path) => {
      try {
        await removeDocumentObject(path);
      } catch (error) {
        logWarning(scope, error);
      }
    })
  );
}

/**
 * After a create: upload `drafts` to the saved expense and add them to its
 * photo list (`alreadySaved` holds photos an earlier attempt attached). A photo
 * counts as saved only when both its upload and the list write succeeded; if
 * the list write fails, this attempt's uploads are deleted and all are failed.
 */
export async function attachPhotosToSavedExpense(input: {
  uid: string;
  expenseId: string;
  drafts: readonly ExpensePhotoDraft[];
  alreadySaved: readonly ExpenseAttachment[];
  save: (attachments: ExpenseAttachment[]) => Promise<unknown>;
  onStatus?: DraftStatusListener;
  nowMs?: number;
}): Promise<{ saved: ExpenseAttachment[]; failed: { id: string; message: string }[] }> {
  const { uploaded, failed } = await uploadExpensePhotos(input);
  if (uploaded.length === 0) return { saved: [...input.alreadySaved], failed };
  const next = mergeExpenseAttachments(input.alreadySaved, uploaded);
  try {
    await input.save(next);
  } catch (error) {
    logWarning("expenseAttachments.saveList", error);
    await deleteExpensePhotosQuietly(
      uploaded.map((a) => a.path),
      "expenseAttachments.cleanupNew"
    );
    const message = "The photo uploaded but couldn't be added to the expense.";
    for (const a of uploaded) input.onStatus?.(a.id, "failed", message);
    return {
      saved: [...input.alreadySaved],
      failed: [...failed, ...uploaded.map((a) => ({ id: a.id, message }))],
    };
  }
  for (const a of uploaded) input.onStatus?.(a.id, "done");
  return { saved: next, failed };
}

/**
 * An edit: upload new photos, then `commit` the edit with the final list (one
 * write, so the photos change only if the edit saves), then delete the removed
 * objects. Any upload failure aborts before the edit is written, and the
 * photos uploaded by this attempt are deleted — the expense is unchanged.
 */
export async function saveEditedExpensePhotos(input: {
  uid: string;
  expenseId: string;
  saved: readonly ExpenseAttachment[];
  removedIds: readonly string[];
  drafts: readonly ExpensePhotoDraft[];
  commit: (attachments: ExpenseAttachment[]) => Promise<unknown>;
  onStatus?: DraftStatusListener;
  nowMs?: number;
}): Promise<ExpenseAttachment[]> {
  const { uploaded, failed } = await uploadExpensePhotos(input);
  if (failed.length > 0) {
    await deleteExpensePhotosQuietly(
      uploaded.map((a) => a.path),
      "expenseAttachments.cleanupNew"
    );
    for (const a of uploaded) input.onStatus?.(a.id, "failed", "Not saved.");
    const n = failed.length;
    throw new ExpenseAttachmentError(
      `${n} photo${n === 1 ? "" : "s"} couldn't upload (${failed[0].message}). Nothing was changed. Retry, or remove ${n === 1 ? "it" : "them"} to save without.`
    );
  }
  const plan = planExpenseAttachmentSave({ saved: input.saved, removedIds: input.removedIds, uploaded });
  try {
    await input.commit(plan.next);
  } catch (error) {
    await deleteExpensePhotosQuietly(
      uploaded.map((a) => a.path),
      "expenseAttachments.cleanupNew"
    );
    for (const a of uploaded) input.onStatus?.(a.id, "failed", "Not saved.");
    throw error;
  }
  for (const a of uploaded) input.onStatus?.(a.id, "done");
  await deleteExpensePhotosQuietly(plan.deletePaths, "expenseAttachments.cleanupRemoved");
  return plan.next;
}

/** A short-lived URL for showing a saved photo (5 minutes, never cached as a URL). */
export function expensePhotoUrl(path: string): Promise<string> {
  return createDocumentSignedUrl(path);
}
