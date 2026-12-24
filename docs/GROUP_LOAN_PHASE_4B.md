# Group Loan, Phase 4B: Route Refactor Only

**Follows:** `GROUP_LOAN_PHASE_4A_UI_PLAN.md`, step 1 of its implementation sequence. **Pure route refactor — no Group Loan functionality, no financial logic, no UI change.** The Group Fund screen's content, behavior, and every existing action are byte-for-byte unchanged; only its file location and its route registration moved.

## What changed

`app/(app)/group-funds/[id].tsx` → `app/(app)/group-funds/[id]/index.tsx`, exactly as the plan's §1 prescribed (the same nested-dynamic-folder convention already used by `app/(app)/spending/[category]/index.tsx`). Done via `git mv`, confirmed by `git status` as a clean rename (`R`) with **zero content diff** — `git diff --stat` on the moved file shows no changes at all.

The file's own imports are all `@/`-aliased (absolute), so moving it one directory deeper required **no import-path edits inside the file itself**.

## Files changed

| File | Change |
|---|---|
| `app/(app)/group-funds/[id].tsx` → `app/(app)/group-funds/[id]/index.tsx` | Moved only (`git mv`); 0 lines of content changed |
| `app/(app)/_layout.tsx` | 1 line: the `<Stack.Screen name="group-funds/[id]">` registration updated to `name="group-funds/[id]/index"` — the file-based route name Expo Router now derives from the new location, matching the exact convention already used for `spending/[category]/index`, `tax/index`, `goals/index`, etc. in the same file |

**Nothing else was touched.** No change to any builder, hook, Firestore rule, Supabase file, or any component inside `components/groupFunds/`.

## Route and navigation changes

**The navigated URL itself does not change.** Expo Router maps an `index.tsx` inside a dynamic folder to the parent segment's own URL — confirmed directly against this repo's own precedent (`shared/utils/spendingDrilldown.ts` navigates to `/spending/${category}`, never `/spending/${category}/index`, for exactly the `spending/[category]/index.tsx` file). The same holds here: `/group-funds/${fund.id}` is still the correct, unchanged URL.

Searched the entire repository for every reference to this route and found:
- `components/groupFunds/GroupFundsList.tsx` (2 call sites: opening an existing fund, opening a newly created one) — uses `router.push(\`/group-funds/${id}\` as Href)`. **No change needed** (confirmed above: the URL is unaffected).
- `shared/config/navigation.ts` and `shared/config/routeRestoration.ts` — both only hold the `"/group-funds/"` URL **prefix** (for push-notification route allow-listing and app-restart route restoration respectively). **No change needed**, same reason.
- `app/(app)/_layout.tsx` — the one place that needed updating (above), since `Stack.Screen`'s `name` prop is the **file-based route name**, not the URL, and that name did change with the file's location.
- No other file (code, not docs) referenced the old path. The historical docs (`docs/SPENDLY-678-group-funds.md`, `docs/SPENDLY-687-group-funds-ui.md`, `docs/GROUP_LOAN_IMPLEMENTATION_AUDIT.md`) still mention the old single-file path; left untouched per "do not modify unrelated files" — they describe history, not current structure, and updating them wasn't asked for.

**Deep links:** unaffected for the same reason — any deep link targeting `/group-funds/{id}` resolves through the same URL-to-route mapping Expo Router has always used for `index.tsx`-backed dynamic segments; nothing about the link format changed.

## TypeScript compatibility

`npx tsc -p tsconfig.json --noEmit` → **exit 0, no errors.** This also implicitly confirms Expo Router's typed-routes (`Href`) understood the new file location correctly, since `GroupFundsList.tsx`'s `router.push(... as Href)` calls type-checked cleanly against the moved route.

## Tests and verification results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| Navigation route-prefix tests | `npx vitest run shared/config/navigation.test.ts shared/config/routeRestoration.test.ts` | **2 files, 46/46 passed**, unmodified |
| Full repository suite (1st run) | `npx vitest run` | 692/693 files passed; 1 file (`scripts/readmodelSyncCore.test.ts`) had 2 failing tests |
| Full repository suite (2nd run, same file isolated) | `npx vitest run scripts/readmodelSyncCore.test.ts` | **45/45 passed in isolation** |
| Full repository suite (rerun, full) | `npx vitest run` | **693/693 files, 9,624/9,624 passed** |

**The one observed failure was pre-existing test-run flakiness, not a regression from this phase:** `scripts/readmodelSyncCore.test.ts` is unrelated to routing/navigation (it tests the Firestore→Supabase sync's resume-point logic), passed cleanly both in isolation and on an unmodified full-suite rerun, and this phase touched zero files in its dependency chain. Noted here for honesty rather than omitted, per this project's "never claim a check passed unless it ran" convention — the stable, reproducible result across two full runs is 693/693.

## Manual QA still required

Per this project's standing convention (no automated screen-rendering tests exist in this repo; UI changes are verified by the user on local Expo web/device with demo data), the user should confirm on a running app:
1. Opening an existing Group Fund from the ledger's Group Funds tab still navigates to and renders the same screen (held total, by-purpose, accounts, history) with no visual difference.
2. Creating a new Group Fund still navigates to its detail screen immediately after creation.
3. The back button / system back gesture from the fund screen still returns to the ledger's Group Funds tab (the `router.canGoBack() ? router.back() : router.replace(...)` fallback inside the screen is unchanged code, but worth confirming post-move).
4. A deep link / push notification pointing at a Group Fund (if any currently exist — `shared/config/navigation.ts`'s allow-list wasn't changed, so this should be unaffected) still opens correctly.

I did not run these manually — this project builds with Expo and these are runtime/navigation behaviors this session's tooling doesn't render; per standing practice, the user verifies UI-affecting changes themselves.

## Regressions or unresolved issues

**None identified.** No financial builder, hook, Firestore rule, Supabase migration, or UI component was touched. The route move is structurally identical to the existing `spending/[category]/index.tsx` precedent already proven in production.

**Stopping here, as instructed. Not proceeding to Phase 4C. Waiting for review.**
