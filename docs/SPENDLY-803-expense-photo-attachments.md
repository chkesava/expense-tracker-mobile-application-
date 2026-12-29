# SPENDLY-803: Photo attachments on Add Expense and Edit Expense

- **Jira:** [SPENDLY-803](https://kesavach.atlassian.net/browse/SPENDLY-803). Standalone story, no epic, no links.
- **Branch:** `feature/SPENDLY-803-expense-photo-attachments`, cut from `origin/main` at `746f30f7`.
- **State:** Built and tested. In Progress. Not merged, not deployed.

## Invariant

Attaching photos never changes how an expense saves. It must not change the amount, balance, dashboard, trip or ledger-event operations that `createExpense` and `updateExpense` commit, and it must never cause a second create. The photo list is an extra field on the same expense document. It is written either:

- in the same `commitMutations` call as an edit, or
- in a separate write that touches only `attachments` and `updatedAt`, after a create or for a photos-only edit.

A photo shows as saved only after both its upload and its metadata write have succeeded.

## What was reused

| Need | Existing piece |
|---|---|
| Private file storage | The `spendly-files` bucket and Edge Function. It proves ownership by reading the owner document from Firestore as the caller. Firebase Storage stays closed to clients. |
| Upload, signed URL and delete | `services/accounts/spendlyFilesClient.ts` |
| Normalising and validating | `prepareGoalImage` and `validatePickedImage` from SPENDLY-614: JPEG, longest edge 1600 px, quality 0.8, 10 MB max |
| Expense writes | `createExpense` is unchanged. `updateExpense` gains an optional `attachments` field. |
| Dependencies | `expo-image-picker`, `expo-image-manipulator` and `expo-image` were already installed. **No new packages and no native config change.** |

## Limits chosen

- At most **5** photos per expense.
- Formats accepted when picking: JPEG, PNG, WebP and HEIC/HEIF.
- Every photo is stored as a **JPEG** at quality 0.8, with a longest edge of **1600 px**.
- At most **10 MB** after compressing. The minimum is 64 px on each side.
- The same limits are enforced in three places: `shared/utils/expenseAttachments.ts`, `firestore.rules` and the Edge Function. A contract test keeps the TypeScript and rules versions in step.

## Data contract

`users/{uid}/expenses/{id}.attachments?: ExpenseAttachment[]`, where each entry is `{ id, path, mimeType: "image/jpeg", sizeBytes, width, height, uploadedAtMs }`.

- `path` is `users/{uid}/expenses/{expenseId}/{id}/receipt.jpg`.
- `id` is generated when the photo is picked and fixes the path. A retry overwrites the same object, and merging by `id` means the list can't hold a duplicate reference.
- **Read model:** the list is display-only, so it rides in the row's `doc` jsonb (READ_MODEL_RULES R2.2). There is no new column, no migration and no `TableSpec` change. `rm_client_apply` only requires `doc` to be an object, so it accepts the list.

## Flows

**Add.** Picked photos show as previews marked "New", and each can be removed. Nothing uploads before Save. On Save:

1. `createExpense` runs, unchanged.
2. The photos upload in parallel. Each shows a spinner while it uploads.
3. `setExpenseAttachments` writes the list alone.

If any photo fails (offline, or the expense hasn't reached the server yet), the expense stays saved. The form switches to **Retry photos / Done without them** and hides Save, so a duplicate expense isn't possible. Photos that did attach show "Saved"; failed ones show "Not uploaded".

**Edit.** Saved photos load through a 5-minute signed URL. Removing one dims it and marks it "Removing", with Undo. New photos are marked "New". On Save, `saveEditedExpensePhotos` runs:

1. Upload the new photos.
2. Commit:
   - if a field changed, `updateExpense` saves the edit and the list in one commit;
   - if only photos changed, `setExpenseAttachments` saves the list with no money operations.
3. Delete the removed objects, best effort, logging any failure.

If any upload fails, or the commit fails, this attempt's uploads are deleted and nothing is written. Cancel performs no writes and no deletes. A photo change also makes the edit count as unsaved, so closing asks "Discard changes?".

**Viewing (added at the owner's request during review).**
- **Transaction Details sheet (Money → Journal) and the full transaction page:** a read-only "Receipt photos · N" card. Tapping a thumbnail shows the photo large in the same sheet, not a nested modal (nested modals broke web focus in SPENDLY-753). It has previous/next, Close and a "Full size" link that opens the signed URL. "See all photos" opens the gallery.
- **Money → Journal → Photos:** a sub-tab next to History, Income, Audit and Data. It shows every receipt photo on the expenses the journal has loaded, newest first and grouped by month, each with the expense's note and amount. Tapping a photo shows it large with its date, amount and **Open transaction**.
  - Reads come from the same `useExpenses` list as the journal, so no listener of its own and the read model is respected. Older months arrive through the same Load older / Load all.
  - 24 photos are shown at a time. Removed expenses are left out.
- **Signed URLs** are reused in memory for 4 minutes of their 5-minute life, so the strip, the large view and the gallery don't each ask the broker again. They are never persisted.

**Permissions.** The app asks only when the user taps Choose from gallery or Take photo. A refusal shows a message pointing to device settings.

**Web.** Choose from gallery works. Take photo is hidden, as in Goal photos.

**Test builds.** When `spendly-files` isn't configured, the section says photos aren't available in this build.

**Income.** The section shows on the expense tab only. Income and transfer forms are unchanged.

## Files changed

- `shared/types/expense.ts`: adds `ExpenseAttachment` and `Expense.attachments?`.
- `shared/utils/expenseAttachments.ts` and its test (new): the path, metadata, normalising, merge and dedupe, the edit plan, and the limit on photo count.
- `shared/utils/expenseAttachments.rules.contract.test.ts` (new): checks that the TypeScript shape and limits match the rules.
- `services/ledger/mutateLedgerTransaction.ts`: `updateExpense` takes an optional `attachments` list; adds `setExpenseAttachments`.
- `services/ledger/mutateLedgerTransaction.test.ts`: confirms the money operations are identical with and without photos, the list is untouched when omitted, duplicates are removed, and the photos-only write is limited to `attachments` and `updatedAt`.
- `services/ledger/expenseAttachmentStore.ts` and its test (new): pick, prepare, upload, and the add and edit flows.
- `components/expense/ExpenseAttachmentsSection.tsx` (new): the receipt-photos UI on the form.
- `components/expense/ExpensePhotoThumb.tsx`, `ExpensePhotoViewer.tsx` and `ReceiptPhotosGallery.tsx` (new): the thumbnail with signed-URL reuse, the read-only viewer, and the Photos gallery.
- `components/ExpenseList.tsx` and `app/(app)/transactions/[id].tsx`: show the viewer on expenses.
- `app/(app)/ledger.tsx` and `providers/LedgerStateProvider.tsx`: add the `photos` Journal sub-tab.
- `shared/utils/expenseAttachments.ts`: adds `collectExpensePhotos`, which builds the gallery list (tested).
- `components/ExpenseForm.tsx`: state, the save order, Retry/Done, and unsaved-change tracking.
- `supabase/functions/spendly-files/handler.ts` and its test: adds the `expenses` path kind, owned by `users/{uid}/expenses/{id}` and limited to JPEG.
- `firestore.rules`: adds `expenseAttachmentOk` and `expenseAttachmentsOk`, enforced on expense create and update.
- `firestore/expenseAttachments.rules.test.ts` (new): emulator tests for the rules.
- `docs/SPENDLY_DOCUMENTS_STORAGE.md` and `docs/PROJECT_CONTEXT.md`: new sections on expense photos.

## Rollout (each step needs approval, in this order)

1. Redeploy the `spendly-files` function (`npm run supabase:deploy:spendly-files`). Until then, the Edge Function rejects every expense photo path as invalid.
2. Deploy the Firestore rules. Until then, saves that include `attachments` still pass, because the current expense rule doesn't check that field. The new rule tightens what is allowed.
3. Release the app and deploy the web build.

## Decisions

1. No background upload queue. Photos need a connection at save time, and a failure leaves the user on the saved expense with Retry. A queue that survives an app restart would be a follow-up ticket.
2. Photos show on both detail views and in the Journal → Photos gallery. The gallery covers the expenses loaded so far, not a server-side "all photos" query. That query would need a new indexed field plus a read-model column and migration, and isn't needed while Load all exists.
3. Soft-deleting an expense keeps its photo files. Account deletion removes them (the existing `users/{uid}/` purge).

## Unresolved risks

- **iOS permission text:** `products/expense.json` doesn't configure `expo-image-picker`. Android gets `CAMERA` from the library manifests, and the Expense receipt scanner already uses the camera, but an iOS Expense build would have no camera or photo-library usage text. The Goal photos and the receipt scanner already have the same gap. Adding the plugin would also add `RECORD_AUDIO` unless `microphonePermission: false` is set, so I left the native config alone.
- **Unreferenced files:** if a cleanup delete fails, the file stays in storage with nothing pointing to it. It is logged, and there is no sweeper (same as Goal photos).
- **Not yet checked on a device or on web:** the user does UI review on local Expo web. Camera capture needs a device or emulator.
