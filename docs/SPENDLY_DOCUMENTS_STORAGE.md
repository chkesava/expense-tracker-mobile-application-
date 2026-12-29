# Account documents storage — deploy runbook (SPENDLY-88)

**Status as of 2026-09-23: nothing in this runbook has been run. The feature is
inert in the app until Steps 1–3 are done.**

This is the setup for Spendly account documents. Unlike
`docs/GANESH_STORAGE_LOCKDOWN.md`, this is not a remediation — it is a
first-time install, written before any object exists so that the permissive
phase GS-001 documents never happens here.

Ticket: **SPENDLY-88**, under epic **SPENDLY-78**.

> **Project (SPENDLY-616):** everything here runs in Spendly's own Supabase
> project, the read-model one (`spmsgncjbnbkxvsbpqlu`,
> `EXPO_PUBLIC_READMODEL_SUPABASE_URL`), **not** the Ganesh Seva project behind
> `EXPO_PUBLIC_SUPABASE_URL`. Run Steps 1–2 in that project's SQL editor. This
> is the one documented write exception in `docs/READ_MODEL_RULES.md` R1.1.
> Earlier builds used the Ganesh project; see "Moving from the Ganesh project"
> below.

---

## What is being stood up

Spendly had no file storage at all before this:

- **Firebase Storage** denies clients everything in `storage.rules` except
  reading `/releases`. Nothing in Expense, Nutrition or Spendly uploads to it.
- **Supabase `ganesh-files`** is pandal-scoped and governed by its own Edge
  Function. Reusing it would couple Spendly to Ganesh infrastructure that still
  has open security tickets, against the multi-app isolation rule in
  `CLAUDE.md`.

So this adds a second, independent bucket and function:

| Piece | Where |
|---|---|
| Bucket `spendly-files`, private | `supabase/spendly-files.bucket-limits.sql` |
| RLS posture (grants nothing) | `supabase/spendly-files.policies.sql` |
| Edge Function `spendly-files` | `supabase/functions/spendly-files/` |
| Object path | `users/{uid}/accounts/{accountId}/{documentId}/{fileName}` |
| Metadata | Firestore `users/{uid}/accountDocuments/{id}` |

Binaries never go to Firestore. Firestore holds only the metadata and the
object key; the key is never a URL, because URLs here expire.

### The security model in one paragraph

The bucket grants nobody anything. The only writer is the service-role key,
which lives solely inside the Edge Function. The function reads the uid out of
the requested path, refuses immediately if it is not the caller's own uid, then
asks Firestore — *as the caller* — for the account document that path names.
Firestore verifies the token signature and applies the personal-tree rules, so a
forged or expired token gets a 401 and a valid token for someone else's account
gets nothing back. Only then is a short-lived signed URL minted. A duress
session's own tree, `users/{uid}_duress/...`, counts as the caller's, as it
does in the Firestore rules; the same Firestore read still has to succeed.

---

## Step 1 — create the bucket

Run `supabase/spendly-files.bucket-limits.sql` in the Supabase SQL editor.

Creates the bucket **private**, with a 10 MB size limit and the four allowed
MIME types. `public = false` is the load-bearing line: a public bucket serves
objects to anyone holding the path, with no signed URL, which would make
everything else here pointless.

If the SQL is refused because `storage.buckets` is owned by
`supabase_storage_admin`, create it in the dashboard instead: **Storage → New
bucket**, name `spendly-files`, Public **off**, then set the file size limit and
MIME types under Configuration.

**Verify:**

```sql
select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'spendly-files';
```

Expected: `public = false`, `file_size_limit = 10485760`, the four types.

---

## Step 2 — confirm nothing grants access

Run `supabase/spendly-files.policies.sql`.

It creates no policies. It drops any that were added by hand during setup and
then prints what is left. **Expected: 0 rows.** A non-empty result means
something can reach these objects without going through the Edge Function.

---

## Step 3 — deploy the Edge Function

```bash
npm run supabase:deploy:spendly-files
```

The script pins `--project-ref spmsgncjbnbkxvsbpqlu`, because the `supabase/`
directory is linked to the Ganesh project and a bare deploy would land there.

`--no-verify-jwt` is set, matching `ganesh-files`: the Authorization header
carries a *Firebase* ID token, not a Supabase JWT, so Supabase's own
verification would reject every legitimate request. The function does its own
verification via Firestore.

### Required function secrets

Set these in **Edge Functions → spendly-files → Secrets** (or
`supabase secrets set`):

| Secret | Value |
|---|---|
| `FIREBASE_PROJECT_ID` | `expenseapp-27f94` |
| `SUPABASE_URL` | the project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | the service-role key |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are normally injected
automatically; `FIREBASE_PROJECT_ID` is not. Without it the function returns
`500 Storage is not configured.` on every request — deliberately, rather than
falling back to a guess.

**The service-role key must never appear anywhere else.** It bypasses RLS
entirely. It is not an `EXPO_PUBLIC_` variable and must not become one.

---

## Step 4 — smoke test

With a real Firebase ID token for an account you own:

```bash
curl -s -X POST "$SUPABASE_URL/functions/v1/spendly-files" \
  -H "authorization: Bearer $FIREBASE_ID_TOKEN" \
  -H "content-type: application/json" \
  -d '{"operation":"download","path":"users/<uid>/accounts/<accountId>/<docId>/file.pdf"}'
```

Then the checks that actually matter — each must fail:

| Request | Expected |
|---|---|
| Another user's path | `403` |
| A path with `..` in it | `400` |
| No `Authorization` header | `401` |
| An expired token | `401` |
| An account id you do not own, under your own uid | `403` |

These same cases are covered by
`supabase/functions/spendly-files/handler.test.ts`, which runs in `npm test`.
The curl pass confirms the deployed function matches the tested handler.

---

## Step 5 — deploy the Firestore rules

The metadata collection `users/{uid}/accountDocuments/{id}` needs a rules
deploy. Run the **Deploy Firestore rules** workflow manually
(`workflow_dispatch`, `dry_run: false`). Merging never ships rules.

Until this runs, document metadata writes are denied and the feature does
nothing in production even if Steps 1–4 are complete.

---

## Save Goals images (SPENDLY-614)

Goal photos use the same bucket and the same Edge Function (in the read-model
project, as everything here since SPENDLY-616), at
`users/{uid}/goals/{goalId}/{imageId}/image.jpg`. The function proves ownership
by reading `users/{uid}/financialGoals/{goalId}` as the caller (the same
mechanism as accounts), and accepts only JPEG/PNG/WebP uploads for goal paths.
The client normalises every photo to a JPEG with the longest edge at most
1600 px before upload.

**Deploy:** redeploy the function (Step 3) so it accepts goal paths, then the
Firestore rules (Step 5). The rules check that a goal's `image.path` is the
caller's own image for that goal. No bucket changes: its MIME list and 10 MB
limit already cover images.

Replacing a photo uploads the new object, saves its metadata on the goal, and
only then deletes the old object. If saving fails, the new object is deleted
again. A cleanup that fails is logged and leaves an unreferenced object (no
sweeper, as below).

---

## Expense receipt photos (SPENDLY-803)

Receipt photos on Add/Edit Expense use the same bucket and Edge Function, at
`users/{uid}/expenses/{expenseId}/{attachmentId}/receipt.jpg`. The function
proves ownership by reading `users/{uid}/expenses/{expenseId}` as the caller,
and accepts only `image/jpeg` for expense paths (the app always normalises to
JPEG, longest edge 1600 px, quality 0.8). At most 5 photos per expense.

Because ownership is proven by the expense document, a photo can upload only
after the expense has reached the server. Add saves the expense first, then
uploads, then writes the photo list alone; a failed photo leaves the expense
saved and offers Retry (never a second save). Edit uploads first, then saves the
edit and the final list in one commit, then deletes removed objects; a failed
edit deletes this attempt's uploads. `attachmentId` is fixed when the photo is
picked, so a retry overwrites the same object.

**Deploy:** redeploy the function (Step 3) so it accepts expense paths, then the
Firestore rules (Step 5), which check each entry's shape and that its `path` is
the caller's photo for that expense. Both before the app release. No bucket
change. Account deletion already covers these objects (everything under
`users/{uid}/`). Soft-deleting an expense keeps its photos.

---

## Moving from the Ganesh project (SPENDLY-616)

Builds before SPENDLY-616 sent files to the `spendly-files` bucket and function
in the Ganesh Seva project. Object paths are unchanged, so Firestore metadata
needs no change. The order:

1. Steps 1–3 above in the read-model project, plus the `FIREBASE_PROJECT_ID`
   secret. Smoke-test (Step 4) against the read-model project URL.
2. Ship a build with SPENDLY-616 (app release and web deploy).
3. If real objects exist in the Ganesh bucket, copy them across with a dry run
   first and explicit approval (not built yet; only needed if objects exist).
   Until they are copied, those documents and photos will not open in new
   builds.
4. Old builds still call the Ganesh project. Remove the Ganesh bucket and
   function only after old builds are gone and any copy is verified.

---

## Account deletion (SPENDLY-711)

Deleting an account removes every object under `users/{uid}/` and
`users/{uid}_duress/` in this bucket. It runs as the `files` phase of
`netlify/functions/delete-account.ts` (`_spendlyFilesPurge.ts`), after both
Firestore trees and before the read-model purge and the Auth user:

- It lists through the Storage API with the read-model service-role key (the
  same `READMODEL_SUPABASE_URL` / `READMODEL_SUPABASE_SERVICE_ROLE_KEY` as the
  read-model purge), one folder level at a time, and deletes in batches of up
  to 1000.
- Every path is checked against the account's two folders before it is
  deleted, so no other user's object is touched.
- It stops inside the 7-second phase budget and simply runs again; the phase
  finishes only when a full listing finds nothing left.
- It fails closed: missing settings or a failed request fail the phase, and the
  still-signed-in user retries. The `auth` phase checks again before deleting
  the login, so a client that skips `files` can't orphan objects.

Deleting one bank account or goal still removes only that document's or
photo's object (as above); there is no background sweeper.

## What is deliberately not here

- **No orphan sweeper** (account deletion aside, see above). A failed upload leaves a `pending` metadata row, which
  the UI shows and offers to retry or remove. That is a visible, user-resolvable
  state rather than a background job reconciling two systems. If pending rows
  accumulate in practice, that is the signal to write one — not before.
- **No documents in statement exports.** SPENDLY-79's PDF and CSV export builds
  from account activities and never reads this collection. The ticket asks for
  that explicitly, and a test in `accountDocuments.test.ts` pins the collections
  as disjoint.
- **No transaction-level attachments.** The ticket lists these as optional. The
  metadata shape has no `activityId`, so adding them later is an additive change
  rather than a migration.
