# SPENDLY-776: Tamagui + Iconoir foundation

**Epic:** [SPENDLY-774](SPENDLY-774-tamagui-design-system.md). **Story branch:** `feature/SPENDLY-776-tamagui-foundation`, cut from the epic branch.

## What was built

| File(s) | Purpose |
|---|---|
| `scripts/metro/tamaguiResolver.js` | Hardened in Story 0; unchanged here. |
| `components/ui/tamagui/typography.ts` | Maps Spendly's `type` scale (titleL/M/S, bodyL/M/S, labelL/M/S) onto Tamagui's font `size`/`lineHeight`/`weight` maps as additional named keys, alongside (not replacing) `@tamagui/config/v6`'s numeric tokens. |
| `components/ui/tamagui/config.ts` | Updated to wire `typography.ts` into the `body`/`heading` fonts. |
| `components/ui/designScope.tsx` | `SpendlyDesignScope`/`useSpendlyDesignScope`: `'legacy' | 'tamagui'`, defaults to `'legacy'`. |
| `components/icons/` | The full Iconoir integration: `AppIcon.tsx`, `registry.ts` (generated), `iconSet.tsx`, `tokens.ts`, `types.ts`, `index.ts`, `iconoirDeepImports.d.ts`, `custom/` (16 icons + a shared frame). |
| `scripts/icons/generate-icon-registry.cjs` | The maintained generator for `registry.ts`, reading `ICONOIR_MIGRATION_MATRIX.md` directly — never hand-edit the generated file. |
| `scripts/module-graph/{diff.cjs,check-module-graph.js}` | The module-graph guard: pure diff logic (unit-tested) plus a CLI for the real, slow verification against actual `expo export --source-maps` output. |
| `scripts/moduleGraphGuard.test.ts`, `scripts/dependencyPins.test.ts`, `lib/iconRegistry.test.ts` | New tests (see below). |
| `app/(app)/_layout.tsx` | Mounts `SpendlyTamaguiProvider` → `SpendlyDesignScope scope="tamagui"` → `IconSetScope set="iconoir"` around the existing `SpendlyUIScope`, Expense only. |
| `iconoir-react-native@7.12.2` | Installed, exact pin. |

## Key design decisions made during this story

- **`iconoir-react-native` ships no per-icon `.d.ts`** (only per-icon `.js`, under `dist/regular/` and `dist/solid/`) — a deep import like `iconoir-react-native/dist/regular/Wallet.js` is untyped by default (`TS2307`). Fixed with one ambient wildcard declaration (`components/icons/iconoirDeepImports.d.ts`), scoped to `registry.ts`'s own deep imports only — not scattered `@ts-ignore`s.
- **The registry is generated, not hand-written.** `scripts/icons/generate-icon-registry.cjs` reads `ICONOIR_MIGRATION_MATRIX.md` directly (219 rows) and:
  - fails loudly if any Iconoir name it would import doesn't actually exist in the installed package (checked against the real `dist/regular/` directory);
  - fails loudly if an Expense/shared-scope Gap icon has no custom component yet;
  - prioritizes a drawn custom icon over the matrix's "weak stand-in" Iconoir name where one exists (**caught during this story**: Receipt and ReceiptText's matrix row lists `Page` as a fallback Iconoir name even though their match quality is `Gap` — the first version of the generator wired them to a generic Page icon instead of the purpose-drawn Receipt/ReceiptText custom icons; fixed by checking the custom-icon list before the matrix's Iconoir column).
- **Two parallel registries, one semantic key set.** `LUCIDE_REGISTRY` (all 219 names, one named import each from `lucide-react-native`) and `ICONOIR_REGISTRY` (215 of 219 — the 4 Ganesh-only gap icons are absent since the Expense shell never requests them) are both keyed by the icon's existing Lucide name. `AppIcon` picks the active one via `useIconSet()`.
- **16 custom SVG icons drawn** for the Expense/shared-scope gaps (IndianRupee, Receipt, ReceiptText, ReceiptIndianRupee, Target, PieChart, IdCard, Layers, CircleDot, CornerDownLeft, Delete, FileQuestion, PartyPopper, PawPrint, Baby, UserMinus), each on Iconoir's 24×24/round-cap/outline conventions. **These are a first engineering pass, not a designer's output** — flagged in `TAMAGUI_DESIGN_SYSTEM.md` §9 for visual review before Stage G3 (which needs the 4 P0 money-identity ones: Rupee, Receipt, ReceiptText, ReceiptIndianRupee) ships to users.
- **Caught and fixed a second design flaw before it shipped:** an early draft defined `IconName` independently in both `types.ts` and the generated `registry.ts`, which would have silently diverged on a future regeneration. Fixed so `types.ts` re-exports the single generated source of truth.

## Verification

- `npx tsc -p tsconfig.json --noEmit`: 0 errors (confirmed after fixing the above issues).
- `npx vitest run lib/iconRegistry.test.ts scripts/moduleGraphGuard.test.ts scripts/dependencyPins.test.ts`: 24/24 new tests pass.
- `npx vitest run lib/ theme/ shared/` (existing suites touched by nothing in this story): unaffected — not re-broken.
- **Real Metro verification** (the authoritative check, same methodology as Phase 1/Story 0):
  - `EXPO_PUBLIC_PRODUCT=expense npx expo export --platform web`: succeeds; bundle contains 175 "tamagui" references and the new icon registry/AppIcon markers.
  - `EXPO_PUBLIC_PRODUCT=ganesh npx expo export --platform web`: succeeds; bundle contains **zero** "tamagui" or "iconoir" references (grep count: 0); size within normal build-hash noise of the Story 0 baseline.
  - `EXPO_PUBLIC_PRODUCT=nutrition npx expo export --platform web`: succeeds; bundle contains **zero** "tamagui" or "iconoir" references.
  - Android (`--platform android --source-maps`), compared module-for-module against the Story 0 baseline (14,051,016 bytes, 6,224 sources) via a full source-map diff: **+198 modules, 0 removed** — 173 from `iconoir-react-native` (the deep per-icon imports) and 25 from the new `components/icons/`/`components/ui/` files. **No Tamagui modules were newly added** (the 504 Tamagui modules already present in Story 0's baseline came from the dev sandbox, which already statically imported the whole Tamagui config — mounting the provider in the real shell didn't add new Tamagui reachability, only new Iconoir/icon-system reachability).
  - **Bundle-size delta (Android, same invocation with `--source-maps` for both sides, so directly comparable):** 14,051,016 → 14,352,388 bytes, **+301,372 bytes (+2.1%)**. An earlier, inconsistent measurement (comparing a `--source-maps` build against a non-source-maps build from a different invocation) wrongly suggested +3.45MB; re-measured consistently and corrected before recording this number.
- Ganesh/Nutrition baselines captured with `scripts/module-graph/check-module-graph.js --capture` and committed under `scripts/module-graph/baselines/`, so future stories can re-run `--check` without re-deriving the comparison by hand.

## Known limitations carried forward

- The 16 custom icons need a design pass before shipping (see above).
- `components/ui/designScope.tsx` is built but not yet consumed — no wrapper branches on it yet (that starts in Stage C, per plan). It is mounted in the Expense shell now so Stage C's wrappers have it available from day one.
- The icon registry's Lucide branch imports 219 names from `lucide-react-native`, which (confirmed via source-map diff) does not newly affect bundle size — the app's existing 435 direct Lucide imports already caused Metro to bundle nearly the library's full icon set (1,763 Lucide sources were already present in the Story 0 baseline, before this story touched anything). This is a pre-existing Lucide/Metro tree-shaking gap, not something this story introduced or needs to fix.
