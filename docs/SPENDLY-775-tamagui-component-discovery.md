# SPENDLY-775: Tamagui v3 component discovery, migration plan & Iconoir matrix

**Epic:** [SPENDLY-774](SPENDLY-774-tamagui-design-system.md). **Story branch:** `feature/SPENDLY-775-tamagui-component-discovery`, cut from the epic branch.

**Docs only. No production code changed.**

## What was produced

| Doc | Content |
|---|---|
| [docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md](ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md) | Every component across all 104 installed `@tamagui/*` packages, checked against the actual installed `.d.ts` exports (not memory or marketing copy). 50 rows: 34 ADOPT, 5 CUSTOMIZE, 1 COMPOSE, 4 INVESTIGATE, 6 SKIP (each with a stated reason). A dedicated deep-dive section on Toast (user-prioritized). |
| [docs/ui-modernization/TAMAGUI_COMPONENT_MIGRATION_PLAN.md](ui-modernization/TAMAGUI_COMPONENT_MIGRATION_PLAN.md) | Every existing Expense reusable component (carried from the Phase 0 inventory, not re-derived) mapped to a Tamagui replacement decision: 15 REPLACE, 17 ADAPT, 16 KEEP, 0 CUSTOM, 8 DEFER. Every REPLACE/ADAPT row names the specific Tamagui primitive; every KEEP/DEFER row states why. |
| [docs/ui-modernization/ICONOIR_MIGRATION_MATRIX.md](ui-modernization/ICONOIR_MIGRATION_MATRIX.md) | All 219 Lucide icons mapped to Iconoir 7.12.2, carried over byte-for-byte from the Phase 0 table and re-verified. 148 exact, 31 close, 20 approx, 20 gap (16 Expense/shared, 4 Ganesh-only). Priority order for the 16 custom SVGs Stage B needs to draw. |
| [docs/ui-modernization/TAMAGUI_DESIGN_SYSTEM.md](ui-modernization/TAMAGUI_DESIGN_SYSTEM.md) | First draft: principles, token layer, the (not-yet-built) scoping and icon mechanisms, component layering, the Toast design, accessibility baseline, explicit out-of-scope list. |

## Method (how discovery was done, not guessed)

1. **Installed-package ground truth.** Wrote `docs/ui-modernization/stage-a-discovery-scripts/dump-tamagui-exports.cjs`, which walks every installed `@tamagui/*` package's `.d.ts` barrel (following `export * from` chains) and lists every named value export. Ran against the exact pinned version (`tamagui@3.3.3`) already installed in this worktree from Story 0 — 104 packages scanned.
2. **Official docs cross-check.** Fetched `tamagui.dev/ui/intro` (confirmed the official category grouping: Base/Forms/Menus/Panels/Content/Functional/Visual — matches what the installed packages show) and `tamagui.dev/ui/stacks`. The `/ui/<category>` sub-pages 404 on the current docs site; `tamagui.dev/docs/components/{sheet,toast}` were used instead for the two components needing platform-specific detail (Sheet's native-mode tradeoffs, Toast's full API).
3. **Toast dependency check.** Confirmed from `@tamagui/toast@3.3.3`'s own `package.json` that it does **not** depend on `burnt` (the optional native-system-toast package) — the "real iOS/Android system toast" mode mentioned in the docs needs a separate install that this epic never makes.
4. **Icon matrix carried over exactly, not re-typed.** Wrote `docs/ui-modernization/stage-a-discovery-scripts/build-iconoir-matrix.cjs`, which reads the Phase 0 table directly from `COMPONENT_MIGRATION_MATRIX.md` and adds only a mechanically-derived "Custom icon required?" column (`Yes` iff match quality is `Gap`). Verified output: 219 rows, 20 Gap rows, 1,413 total file-usages — exactly matching Phase 0's own stated totals (1,054+193+84+82=1,413), confirming no transcription drift.
5. **Dropped an unverified addition.** An initial draft added an "Area" column (which Stage G1–G8 story each icon belongs to), hand-mapped from memory of the Phase 0 area breakdown. Caught mid-draft that this would have shipped partially fabricated/error-prone data (duplicate-key bugs in the mapping, assignments not grounded in the actual source table) — removed it rather than ship unverified analysis as fact. The matrix only contains fields traceable to a verified source.

## Verification

- `npx tsc -p tsconfig.json --noEmit`: not affected (docs + two standalone `.cjs` discovery scripts outside `tsconfig.json`'s scope).
- Both discovery scripts re-run successfully from their final location (`docs/ui-modernization/stage-a-discovery-scripts/`) after being moved out of `scripts/`, confirming they're genuinely reproducible, not one-off scratch work: `dump-tamagui-exports.cjs` lists 104 packages; `build-iconoir-matrix.cjs` regenerates the exact 219-row table, diffed byte-identical against what's embedded in `ICONOIR_MIGRATION_MATRIX.md`.
- No icon names or Tamagui component names in any doc were invented — every row in both the component catalog and the icon matrix traces to an installed package's actual export list or an already-verified Phase 0 finding.

## Decisions requiring a stage-B/C/D follow-up (not resolved by this story)

- `SpendlyDesignScope` and `IconSetContext` are designed in `TAMAGUI_DESIGN_SYSTEM.md` but not yet built — Stage B.
- The 16 custom Expense/shared icon SVGs are specified (priority order, visual style constraints) but not yet drawn — Stage B.
- Toast's accessibility announcement behavior (live region role) needs an on-device TalkBack check before Stage C ships — flagged as INVESTIGATE, not assumed.
- `ContextMenu`'s native long-press behavior is unverified — flagged INVESTIGATE, not relied on for Stage D's required interactions.
