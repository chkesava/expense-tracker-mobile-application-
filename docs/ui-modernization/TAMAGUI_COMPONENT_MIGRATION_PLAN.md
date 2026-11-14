# Tamagui Component Migration Plan (Phase 2, Stage A)

| | |
|---|---|
| Date | 2026-11-15 |
| Scope | Docs only. SPENDLY-775. Maps every Expense reusable UI component (from the Phase 0 audit, [COMPONENT_MIGRATION_MATRIX.md](COMPONENT_MIGRATION_MATRIX.md)) to its Tamagui v3 replacement decision. |
| Decisions | **REPLACE** (internals move to Tamagui, API unchanged) · **ADAPT** (API unchanged, only a piece of the internals changes, e.g. one sub-part) · **KEEP** (no Tamagui involvement) · **CUSTOM** (a new Spendly-only primitive built on Tamagui, no legacy twin) · **DEFER** (a later-stage decision, not Stage B/C/D/E/F) |
| Risk | **H**igh (shared by other products, or the app shell) · **M**edium (wide Expense blast radius / behavioural risk) · **L**ow (local, few consumers) |

All consumer counts and products are carried over from the Phase 0 audit (verified against the repo on 2026-11-14) and are not re-derived here. Every row keeps the component's existing public API — screens do not change when a primitive migrates, per `CLAUDE.md`'s "preserve existing architecture and shared UI wrappers".

---

## A. Gluestack-backed wrappers → Tamagui internals

| Existing Component | File | Consumers | Products | Tamagui Replacement | Decision | Risk |
|---|---|---|---|---|---|---|
| `Button` | `components/ui/Button.tsx` | 228 (158 E, 55 G, 6 N, 9 other) | **E, G, N** | `@tamagui/button` `Button`/`ButtonText`/`ButtonIcon`, behind `SpendlyDesignScope` | **REPLACE** (Expense-scope internals only; Gluestack internals untouched for Ganesh/Nutrition's default rendering) | **H** |
| `Input` | `components/ui/Input.tsx` | 127 (83 E, 37 G, 4 N, 3 other) | **E, G, N** | `@tamagui/input` `Input` + `@tamagui/field` `Field`/`FieldError`/`FieldDescription` for the error/helper slots | **REPLACE** (Expense scope) | **H** |
| `Card` | `components/ui/Card.tsx` | 46 (37 E, 8 N, 1 Sh) | E, N | `@tamagui/card` `Card`/`CardHeader`/`CardFooter` + `@tamagui/shapes`/`Surface` for the glass variant | **REPLACE** (Expense scope) | M |
| `Chip` | `components/ui/Chip.tsx` | 89 (88 E, 1 Sh) | Expense only | Not a Gluestack component today (plain Pressable) — restyle via `@tamagui/toggle-group`'s `ToggleGroup.Item` pattern, or keep Pressable and only swap icons | **ADAPT** (token/icon restyle; component model unchanged unless ToggleGroup proves a cleaner fit in Stage D) | L |
| `SegmentedControl` | `components/ui/SegmentedControl.tsx` | 13 (12 E, 1 Sh) | Expense only | `@tamagui/toggle-group` `ToggleGroup` (single-select) | **REPLACE** | L |
| `AddFab` | `components/ui/AddFab.tsx` | 9 (2 E, 6 G, 1 Sh) | **E, G** | `@tamagui/button` `Button` (`circular`) | **REPLACE** (Expense scope; the IconSet context keeps Ganesh on Lucide regardless) | M (Ganesh-visible) |
| `GlassSurface` | `components/ui/GlassSurface.tsx` | 4 | Expense only | None — stays on `expo-blur` directly | **KEEP** | L |
| `DashboardSkeleton` (ui) | `components/ui/DashboardSkeleton.tsx` | 0 (dead) | — | — | **KEEP** (delete in a cleanup story, with approval — not this epic's job to silently remove dead code) | L |

## B. Vendored Gluestack primitives (`components/ui/<lowercase>/`) → retired

| Existing Component | File | Consumers | Tamagui Replacement | Decision | Risk |
|---|---|---|---|---|---|
| `button/` | `components/ui/button/index.tsx` | 2 (`ui/Button`, dev sandbox) | n/a | **KEEP until** `ui/Button`'s Tamagui path is proven in Stage C, **then DEFER its deletion** to a later close-out cleanup (needs Ganesh/Nutrition to never be on the Tamagui path, which the design scope already guarantees — deletion is safe once confirmed, but that confirmation is Stage H's job, not C's) | M |
| `input/`, `form-control/` | same dir | 2 each | `@tamagui/input`, `@tamagui/field` | Same as above | M |
| `card/` | same dir | 1 | `@tamagui/card` | Same as above | L |
| `modal/` | same dir | 2 (`common/Modal`, `GlobalSearchModal`) | `@tamagui/sheet`/`@tamagui/dialog` | Same as above | H |
| `alert-dialog/` | same dir | 1 (`common/Dialog`) | `@tamagui/alert-dialog` | Same as above | H |
| `toast/` | same dir | 1 (`lib/toast.tsx`, visuals only) | `@tamagui/toast` | Same as above | M |
| `gluestack-ui-provider/` | same dir | 1 (`app/_layout.tsx`) | n/a | **KEEP** — the root Gluestack provider stays mounted for Ganesh/Nutrition/legacy Expense paths; it is never removed by this epic (removing it is explicitly out of scope per the epic's constraints) | **H** |

Deletion of the vendored Gluestack folders is **not** a Stage B–F action. It is a Stage H candidate only if every consumer above is confirmed Tamagui-only for Expense and the legacy path is provably dead — and even then needs explicit approval, since `CLAUDE.md` says not to remove dependencies without a decision point.

## C. `components/common/` → Tamagui internals (same API)

| Existing Component | File | Consumers | Products | Tamagui Replacement | Decision | Risk |
|---|---|---|---|---|---|---|
| `Modal` | `components/common/Modal.tsx` | 77 (74 E, 3 Sh) | Expense (+3 shared call sites) | `@tamagui/sheet` `Sheet` + `@tamagui/adapt` `Adapt` (centred `Dialog` at medium/expanded widths) | **REPLACE** (highest-risk single change in the epic — 77 consumers; needs the full web focus/keyboard regression named in Stage D) | **H** |
| `Dialog` | `components/common/Dialog.tsx` | 9 (6 E, 1 G, 2 other) + the global `appDialog` host | E, **G** (`app/(ganesh)/seva/[id].tsx`) | `@tamagui/alert-dialog` `AlertDialog` | **REPLACE** (Expense scope only — the Ganesh consumer keeps the legacy path via the design scope default) | **H** (global host, one Ganesh consumer to protect) |
| `ActionMenuSheet` | `components/common/ActionMenuSheet.tsx` | 9 (7 E, 2 other) | Expense (+ global host) | `@tamagui/menu` `Menu` (wide web) / `@tamagui/sheet` `Sheet` (phone), via `Adapt` | **REPLACE** | M |
| `DateField` | `components/common/DateField.tsx` | 41 | Expense only | `@tamagui/field` `Field` wrapping the existing `DatePickerPanel` | **ADAPT** (only the FormControl/error wrapper moves; the custom date-grid panel stays as-is) | M |
| `DatePickerPanel` | `components/common/DatePickerPanel.tsx` | 1 (`DateField`) | Expense only | n/a (custom calendar grid; Tamagui has no date-grid component) | **KEEP** (icon/token restyle only) | L |
| `DayOfMonthSelect`, `MonthYearSelect` | `components/common/*.tsx` | 1 each | Expense only | `@tamagui/select` `Select` | **DEFER** (small, low-value; revisit once `Select`'s pattern is proven on a higher-traffic screen in Stage D) | L |
| `SheetActions` | `components/common/SheetActions.tsx` | 39 | Expense only | Inherits from `ui/Button`'s migration automatically (it only composes `Button`) | **ADAPT** (no direct change needed — follows Button) | L |
| `Amount` | `components/common/Amount.tsx` | 110 (106 E, 1 Sh, 2 other) | Expense (+public pages) | `@tamagui/text` `SizableText` for the text frame only | **ADAPT** (typography/token restyle only — **the formatting/ghosting/animation logic is explicitly out of scope**; this is a financial-display component and `CLAUDE.md` forbids UI work from touching financial logic) | **M** (financial display; style-only change, verified with a visual diff, not a logic change) |
| `AnimatedCounter` | `components/common/AnimatedCounter.tsx` | 1 (`Amount`) | Expense only | n/a (Reanimated-driven number tween; no Tamagui equivalent) | **KEEP** | L |
| `LiabilityAmount`, `CurrencyPrefix` | `components/common/*.tsx` | 2 / 21 | Expense only | Inherits from `Amount` | **ADAPT** (follows Amount) | L |
| `DebtCard` | `components/common/DebtCard.tsx` | 2 | Expense only | `@tamagui/card` `Card` | **ADAPT** | L |
| `EmptyState` | `components/common/EmptyState.tsx` | 65 (64 E, 1 Sh) | Expense only | `@tamagui/stacks` `YStack` + `@tamagui/text` `H4`/`Paragraph` + `ui/Button` | **REPLACE** | M |
| `EmptyStateIllustration` | `components/common/EmptyStateIllustration.tsx` | 2 | Expense only | n/a (bespoke SVG illustrations) | **KEEP** (Iconoir-style refresh only, Stage G scope) | L |
| `ErrorState` | `components/common/ErrorState.tsx` | 60 (55 E, 3 G, 2 other) | **E, G** | `@tamagui/stacks` `YStack` | **REPLACE** (Expense scope; the 3 Ganesh consumers keep the legacy render via the design scope default) | **H** (Ganesh-visible) |
| `LoadingState` | `components/common/LoadingState.tsx` | 23 | Expense only | `@tamagui/spinner` `Spinner` | **ADAPT** | L |
| `Skeleton` family | `components/common/Skeleton.tsx` | 37 (25 E, 9 G, 3 Sh) | **E, G** | n/a (Reanimated shimmer; no Tamagui skeleton primitive) | **KEEP** (token-colour restyle only) | **M** (Ganesh-visible) |
| `SearchBar` | `components/common/SearchBar.tsx` | 27 (18 E, 9 G) | **E, G** | `@tamagui/input` `Input` | **REPLACE** (Expense scope; icon via the IconSet context default keeps Ganesh on Lucide) | **H** (Ganesh-visible) |
| `SwipeableRow` | `components/common/SwipeableRow.tsx` | 1 (`ExpenseList`) | Expense only | n/a (gesture-handler `Swipeable`) | **KEEP** (prop type changes from `LucideIcon` to a Spendly `AppIconComponent` — Stage B) | L |
| `CelebrationOverlay`, `OfflineBanner`, `AppErrorBoundary`, `SplashAnimationOverlay`, `WebWidthConstraint` | `components/common/*.tsx` | 1 each (global, root-mounted) | All (root) | n/a or minor (icon swap only for OfflineBanner) | **KEEP** | M (global, low-frequency change) |
| `ReadModelFreshnessBadge` | `components/common/ReadModelFreshnessBadge.tsx` | 10 | Expense only | `@tamagui/text` `SizableText` | **ADAPT** (style only — **the freshness-state logic is a read-model invariant and is never touched**) | L |

## D. Overlay/system components outside `ui/`/`common/`

| Existing Component | File | Consumers | Tamagui Replacement | Decision | Risk |
|---|---|---|---|---|---|
| Toast system | `lib/toast.tsx`, `lib/toastHosts.ts` | 164 (47 G, 6 N, rest E) | `@tamagui/toast` as the rendering engine behind the unchanged facade | **ADAPT** (see Stage C design below — the facade API is additive-only, so all 164 callers keep working unmodified) | **H** (all 3 products call the facade, but only the Expense render path changes) |
| `appDialog` + `AppDialogProvider` | `lib/appDialog.ts`, `providers/AppDialogProvider.tsx` | 54 (E) + Auth/payment | Follows `Dialog`/`ActionMenuSheet`'s migration | **ADAPT** | M |
| `AddActionSheet` | `components/AddActionSheet.tsx` | (app) layout | Follows `Modal`'s migration; icons via `AppIcon` | **ADAPT** | M |
| `GlobalAddModals` | `components/GlobalAddModals.tsx` | (app) layout | Follows `Modal`'s migration | **ADAPT** | M |
| `GlobalSearchModal` | `components/search/GlobalSearchModal.tsx` | (app) layout | Moves off raw `ui/modal` onto `common/Modal`'s (now Tamagui) implementation | **REPLACE** | M |
| `UpdateAvailableSheet` | `components/UpdateAvailableSheet.tsx` | root (all products) | `@tamagui/sheet` `Sheet`, scoped — **DEFER**: this mounts at the true app root, before any per-product scope is established, so it needs a specific design-scope check before it can move; not assumed safe for Stage D | **DEFER** | M (global) |
| `SideDrawer`, `MonthDrawer` | `components/*.tsx` | Expense shell | `@tamagui/sheet` `Sheet` (`position="left"` for SideDrawer) | **DEFER** to a post-Stage-D story (not named in the current stage list; flag for a Stage D+ addendum or a new story if the epic needs one) | M |
| 45 direct RN `<Modal>` files (41 E, 2 G, 2 shared) | see Phase 0 audit §A.4 | 45 | `common/Modal`'s (now Tamagui) implementation | **DEFER** (migrate opportunistically, one file per story, after `common/Modal` itself is proven in Stage D — not a bulk conversion) | M |
| `Alert.alert` (~26 files, mostly Ganesh) | — | — | n/a | **KEEP** (Ganesh's own decision, out of this epic's scope) | — |

## E. Layout, navigation, dashboard primitives

| Existing Component | File | Consumers | Tamagui Replacement | Decision | Risk |
|---|---|---|---|---|---|
| `PageShell`, `PageHeader`, `PageListStateScroll` | `components/layout/*` | 56/47/13 (Nutrition uses Shell+Header) | None — these own the #307/#308 responsive work | **KEEP** (icon swap in the header slot only) | **M** (Nutrition-visible) |
| `ResponsiveGrid`, `chrome.ts`, bottom-clearance hooks | `components/layout/*` | 1+ | None | **KEEP** | L |
| `BottomNav`, `MobileActionDock` | `components/BottomNav.tsx`, `MobileActionDock.tsx` | (app) layout | `@tamagui/tabs` `Tabs` is a candidate for the *tab semantics*, but the existing glass/blur visual treatment (`GlassSurface`) stays — this is `ADAPT`, not a full `Tabs` swap, since the current implementation already has bespoke active/inactive glass styling that a generic `Tabs` would have to re-derive anyway | **ADAPT** (icon migration via `AppIcon`; tab-bar structure kept) | M (nav identity) |
| `DesktopSidebar`, `TabSwipeArea`, `TabSwipeContext`, `HorizontalSwipeBoundary` | `components/navigation/*` | Expense shell (+1 Ganesh: `FilterChips`) | None | **KEEP** (icon swap in the sidebar only) | L |
| Dashboard primitives (`MetaLabel`, `Pill`, `Tone`, …) | `components/dashboard/primitives.tsx` | 101 (E) | `@tamagui/text` `SizableText`, `@tamagui/core` `Theme` | **DEFER** (token restyle is in scope eventually, but this is 101 consumers of a file that isn't named in Stages B–F; treat as a post-F candidate, likely its own Dashboard-migration story) | M |
| `FinancialAmount`, `ProgressIndicator` | `components/dashboard/*` | E (+`common/DebtCard`) | n/a | **KEEP** (financial display logic untouched; style-only if ever revisited) | M |
| `RangeSegmentedControl` | `components/dashboard/RangeSegmentedControl.tsx` | 1 | `@tamagui/toggle-group` `ToggleGroup` | **DEFER** (fold into `ui/SegmentedControl`'s migration if/when it's revisited, optional) | L |

## F. Charts — out of this epic

The Phase 0 audit's chart findings (hand-built SVG charts, a possible Victory Native XL pilot) are **unrelated to Tamagui/Iconoir** and are not touched by SPENDLY-774. No row needed.

## G. Out of scope (Ganesh / Nutrition kits) — listed for isolation only

| Kit | Location | Note |
|---|---|---|
| Ganesh UI kit | `components/ganesh/ui/*`, `components/ganesh/*`, `components/ganesh/chrome/*` | **Never migrated.** Stays on Lucide and its current primitives. The design-scope default and IconSet default both resolve to the legacy path for every Ganesh screen, with no per-file change required there. |
| Nutrition kit | `components/nutrition/*` | **Never migrated.** Uses the `components/ui` barrel (Button/Card/Input) and gets the legacy render by default, same mechanism. |

---

## Decision counts

| Decision | Rows | Representative risk |
|---|---|---|
| REPLACE | 15 | Button, Input, Card, SegmentedControl, AddFab, Modal, Dialog, ActionMenuSheet, EmptyState, ErrorState, SearchBar, GlobalSearchModal, + the retired Gluestack primitives folder |
| ADAPT | 17 | Chip, DateField, Amount family, DebtCard, LoadingState, Toast facade, appDialog, AddActionSheet, GlobalAddModals, BottomNav/MobileActionDock, ReadModelFreshnessBadge |
| KEEP | 16 | GlassSurface, DatePickerPanel, AnimatedCounter, Skeleton, SwipeableRow, global root components, PageShell/Header, DesktopSidebar, FinancialAmount, Alert.alert, charts (out of scope), Ganesh/Nutrition kits |
| CUSTOM | 0 | No brand-new Spendly-only primitive without a legacy twin is required by the current stages; `components/ui/primitives/` (Badge, Avatar, Separator, Spinner, Tabs, Progress — Stage C) are **new additions**, not replacements, and are catalogued in TAMAGUI_FULL_COMPONENT_CATALOG.md instead of here since there's no "existing implementation" column to fill for them |
| DEFER | 8 | `UpdateAvailableSheet`, `SideDrawer`/`MonthDrawer`, the 45 direct RN Modal files, `DayOfMonthSelect`/`MonthYearSelect`, dashboard primitives, `RangeSegmentedControl` |

Nothing was mechanically replaced. Every REPLACE/ADAPT row above has a named Tamagui primitive and a reason; every KEEP/DEFER row states why migrating it now wouldn't be a genuine improvement, or why it needs its own decision point later.
