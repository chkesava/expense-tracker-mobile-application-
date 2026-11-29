# SPENDLY-774: Spendly Expense Design System — Tamagui v3 + Iconoir (Phase 2)

**Epic branch:** `feature/SPENDLY-774-tamagui-design-system`, cut from `main` at `64b853a1`.

**Worktree:** `C:\dev\expense-ui-modernization`.

**Scope: Expense only.** Ganesh Seva and Nutrition Tracker are never migrated by this epic and must render identically after every story — verified by module-graph diffs (`npx expo export`) and, from Stage F onward, screenshot checks.

## Background

- Phase 0 (architecture audit, untracked in `main`, carried onto this branch in Story 0): [docs/ui-modernization/PHASE_0_ARCHITECTURE_AUDIT.md](ui-modernization/PHASE_0_ARCHITECTURE_AUDIT.md), [COMPONENT_MIGRATION_MATRIX.md](ui-modernization/COMPONENT_MIGRATION_MATRIX.md).
- Phase 1 (Tamagui compatibility POC, `experiment/tamagui-compatibility-poc` @ `c6835b29`, CONDITIONAL GO): [docs/ui-modernization/TAMAGUI_COMPATIBILITY_REPORT.md](ui-modernization/TAMAGUI_COMPATIBILITY_REPORT.md), [TAMAGUI_POC_RESULTS.md](ui-modernization/TAMAGUI_POC_RESULTS.md).
- The owner's decision: adopt Tamagui v3.3.3 (exact pin, no compiler) as Expense's primary UI library and Iconoir 7.12.2 as Expense's icon set, via the scoped Metro resolver proven in Phase 1.

## Stories

| Story | Jira | Scope | State |
|---|---|---|---|
| Story 0 | — (epic setup) | Epic branch, carry over Phase 1 POC, harden the scoped resolver, fix the stale Firebase comment, type-fix the theme adapter, resolver unit tests | Merged to the epic branch (`17128084`) |
| A | SPENDLY-775 | Component discovery: full Tamagui catalog, component migration plan, Iconoir matrix, design-system first draft (docs only) | Merged to the epic branch (`0b20d3b3`) |
| B | SPENDLY-776 | Foundation: hardened resolver extraction (done in Story 0), Iconoir install, icon registry, Tamagui provider in the Expense shell | Merged to the epic branch (`8c693569`) |
| C | SPENDLY-777 | Core primitives (Button/Input/Card/Chip/SegmentedControl on Tamagui) + centralized Toast | Merged to the epic branch (`4be60015`) |
| D | SPENDLY-778 | Interactive components: Dialog, Sheet, Menu, Select, Popover, Tooltip, Accordion | Merged to the epic branch (`90a23af3`) |
| E | SPENDLY-779 | Forms: React Hook Form + Zod integration | Merged to the epic branch (`0138988d`) |
| F | SPENDLY-780 | First full screen migration: Settings | To Do |
| G1 | SPENDLY-781 | Icon migration: navigation & chrome | To Do |
| G2 | SPENDLY-782 | Icon migration: dashboard | To Do |
| G3 | SPENDLY-783 | Icon migration: money, ledger & accounts | To Do |
| G4 | SPENDLY-784 | Icon migration: investments, markets & portfolio | To Do |
| G5 | SPENDLY-785 | Icon migration: analytics & spending | To Do |
| G6 | SPENDLY-786 | Icon migration: planning (goals, decisions, what-if, runway, budgets) | To Do |
| G7 | SPENDLY-787 | Icon migration: settings, onboarding, auth & landing (Expense) | To Do |
| G8 | SPENDLY-788 | Icon migration: shared components via IconSet context (ratchet to zero) | To Do |
| H | SPENDLY-789 | Close-out report, design system doc finalized | To Do |

## Key decisions (updated as stories land)

- **Tamagui adoption mechanism:** a scoped Metro resolver (`scripts/metro/tamaguiResolver.js`) enables package-exports resolution only for `tamagui`/`@tamagui/*` specifiers. Verified in Phase 1 and re-verified in Story 0: zero existing modules re-resolve, Firebase's module graph is unchanged, and Ganesh/Nutrition bundles contain zero Tamagui references.
- **Product isolation:** `SpendlyDesignScope` (Stage B) defaults to `"legacy"`; only `app/(app)/_layout.tsx` sets it to `"tamagui"`. Every migrated wrapper keeps its existing public API.
- **Icon isolation:** an `IconSetContext` (Stage B) defaults to `"lucide"`; only the Expense shell sets `"iconoir"`. Ganesh (86 files) and Nutrition (10 files) are never touched.
- **Toast:** the existing `lib/toast.tsx` facade stays the only public API (164 callers across all three products). Tamagui's `@tamagui/toast` becomes the rendering engine behind it for Expense only; Ganesh/Nutrition keep the existing Gluestack-backed viewport. See [TAMAGUI_DESIGN_SYSTEM.md §6](ui-modernization/TAMAGUI_DESIGN_SYSTEM.md#6-toast-user-prioritized-see-the-full-write-up-in-tamagui_full_component_catalogmd-4).
- **No compiler, no global package-exports change, exact dependency pins only** (`tamagui@3.3.3`, `@tamagui/config@3.3.3`, `iconoir-react-native@7.12.2`) — enforced by a dependency-pin test (Stage B).
- **20 Lucide icons have no Iconoir equivalent** (16 in Expense/shared scope, 4 Ganesh-only) and need custom SVGs — see [ICONOIR_MIGRATION_MATRIX.md](ui-modernization/ICONOIR_MIGRATION_MATRIX.md). The 4 highest-priority (P0) are IndianRupee, Receipt, ReceiptText, ReceiptIndianRupee.

## Verification run at every story

- `npx tsc -p tsconfig.json --noEmit` — 0 errors required.
- `npm test` — full suite, no new failures.
- `node scripts/module-graph/check-module-graph.js --check <product> <sourceMapPath>` (Stage B onward) — Ganesh and Nutrition's module sets must stay byte-identical to the committed baselines in `scripts/module-graph/baselines/`.
- Bundle-size tracking against the Phase 1 POC baseline (Expense Android 14,051,348 B / web 11,941,506 B raw / 2,690,356 B gzip).
- Device QA on the owner's phone (Spendly Test, Firebase emulator) from Stage C onward.

## Risks carried from Phase 1 into this epic

- `common/Modal` → Tamagui `Sheet` is the single highest-risk change (77 consumers) — scheduled for Stage D with a full web focus/keyboard regression.
- Web Sheet/Popover containment inside the app's 480px column (a Phase 1-observed limitation) must be fixed before Stage D ships any overlay migration.
- `Select`'s display-label bug (Phase 1: showed the raw value instead of a label) is fixed by always passing an explicit `textValue`/label per item — a Stage D requirement, not optional.
