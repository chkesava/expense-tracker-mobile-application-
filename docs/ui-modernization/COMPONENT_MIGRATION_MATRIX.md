# UI Modernization — Component Migration Matrix

Companion to [PHASE_0_ARCHITECTURE_AUDIT.md](PHASE_0_ARCHITECTURE_AUDIT.md). Analysis only (2026-11-14); nothing has been changed.

**How to read this**
- **Consumers** counts the files that import the component (barrel imports resolved to the real file; test files excluded).
- Product codes: **E** Expense, **G** Ganesh Seva, **N** Nutrition, **Sh** shared (ui, common, layout, navigation), **O** other (root app, auth, lib, providers).
- **Tamagui equivalent** names Tamagui 3.3.3 exports (VERIFIED from https://unpkg.com/tamagui@3.3.3/dist/esm/index.native.js). It applies only if the Phase 1 spike is a go; see audit §5.
- **Recommended path** is the primary recommendation: keep the API and swap the internals, without Tamagui.
- **Risk:** **H** = shared by several products or the app shell; **M** = wide Expense blast radius; **L** = local.

The guiding rule is that **every exported API stays the same**. Screens do not change when a primitive is migrated.

---

## A. Reusable UI components

### A.1 `components/ui/` — app wrappers (public API)

| Existing component | File | Direct consumers | Built on today | Proposed Tamagui equivalent | Recommended path (no Tamagui) | Migration risk |
|---|---|---|---|---|---|---|
| `Button` (variants primary, filled, secondary, outline, destructive, ghost, text, tonal, elevated; sizes sm, md, lg, icon; `loading`, `haptic`, `labelLines`) | `components/ui/Button.tsx` | **228** (E 158, G 55, N 6, Sh 7, O 2) | Gluestack `createButton`, `useTheme`, `gluestackSchemeFor`, haptics | `Button` (+ `styled()` variants), `Spinner` | In-house Pressable, Reanimated press scale, tokens. Keep the variant map. Use the Expense look only inside `SpendlyDesignScope`. | **H** (all 3 products) |
| `Input` (`label`, `error`, `helperText`, `leadingIcon`, `trailingIcon`) | `components/ui/Input.tsx` | **127** (E 83, G 37, N 4, O 2, Sh 1) | Gluestack `createInput` and `createFormControl`, `className` | `Input`, `Label`, `XStack`, `Paragraph` | RN `TextInput` plus tokens. Keep the props. Error and helper text go in `components/ui/FieldMessage` (internal). | **H** |
| `Card` (variants outlined, elevated, filled, tonal, glass; `elevation`, `radius`, `loading`, `empty*`, `density`, `onPress`) | `components/ui/Card.tsx` | **46** (E 37, N 8, Sh 1) | Gluestack card shell (`tva`, `className`), StyleSheet, Reanimated | `Card` (Card.Header and Card.Footer) | Drop the Gluestack shell and keep the existing StyleSheet body (it already does most of the work) | M (E + N) |
| `Chip` (`selected`, `tone`, `appearance`, `size`, `icon`) | `components/ui/Chip.tsx` | **89** (E 88, Sh 1) | RN Pressable and StyleSheet | `ToggleGroup.Item` / `Button size="$2"` | **No change needed** (not Gluestack). Restyle through tokens and swap the icon to AppIcon. | L |
| `SegmentedControl<T>` | `components/ui/SegmentedControl.tsx` | **13** (E 12, Sh 1) | RN Pressable and StyleSheet | `Tabs` / `ToggleGroup` | **No change needed**. Token restyle only. | L |
| `AddFab` | `components/ui/AddFab.tsx` | **9** (E 2, G 6, Sh 1) | RN, Reanimated, Lucide `Plus` | `Button circular` | Keep. Get the icon through `AppIcon`; the context default keeps Ganesh on Lucide. | M (Ganesh visible) |
| `GlassSurface`, `GlassBlurScope`, `GlassBlurTarget` | `components/ui/GlassSurface.tsx` | **4** (E 3, Sh 1) | expo-blur, expo-linear-gradient | none (keep expo-blur) | **Keep as is** | L |
| `DashboardSkeleton` (ui) | `components/ui/DashboardSkeleton.tsx` | **0 (dead)** | Skeleton | — | Delete (cleanup story, with approval) | L |
| `cardDensity` helpers | `components/ui/cardDensity.ts` | 1 (+ test) | Pure TS | — | Keep; promote to component tokens | L |
| `glassTokens` | `components/ui/glassTokens.ts` | 3 (+ 3 tests) | Pure TS | — | Keep | L |
| Barrel | `components/ui/index.ts` | 9 (all Nutrition) | — | — | Keep the exports stable | M (Nutrition) |

### A.2 `components/ui/<lowercase>/` — vendored Gluestack primitives (internal)

| Existing component | File | Direct consumers | Proposed Tamagui equivalent | Recommended path | Migration risk |
|---|---|---|---|---|---|
| `button/` (Button, ButtonText, ButtonSpinner, ButtonIcon, ButtonGroup) | `components/ui/button/index.tsx` | 2 (`ui/Button`, dev sandbox) | `Button`, `Spinner` | Delete once `ui/Button` is internalised | M |
| `input/` (Input, InputField, InputIcon, InputSlot) | `components/ui/input/index.tsx` | 2 (`ui/Input`, sandbox) | `Input` | Delete after `ui/Input` | M |
| `form-control/` (FormControl, Label, Error, Helper) | `components/ui/form-control/index.tsx` | 2 (`ui/Input`, `common/DateField`) | `Label`, `Paragraph`, `Fieldset` | Replace with an internal `FieldMessage` | M |
| `card/` (Card, cardStyle) | `components/ui/card/index.tsx`, `styles.tsx` | 1 (`ui/Card`) | `Card` | Delete after `ui/Card` | L |
| `modal/` (Modal, Backdrop, Content, Header, Body, Footer, CloseButton) | `components/ui/modal/index.tsx` | 2 (`common/Modal`, `GlobalSearchModal`) | `Dialog` / `Sheet` (v3: Sheet.Container and Sheet.Background, Adapt) | RN `Modal` plus Reanimated backdrop and content inside `common/Modal` | **H** (77 sheet consumers sit behind it) |
| `alert-dialog/` | `components/ui/alert-dialog/index.tsx` | 1 (`common/Dialog`) | `AlertDialog` | RN `Modal` plus Reanimated inside `common/Dialog` | H (global `appDialog` host) |
| `toast/` (Toast, ToastTitle, ToastDescription, useToast) | `components/ui/toast/index.tsx` | 1 (`lib/toast.tsx`, visuals only); `useToast` 0 | `Toast` (`@tamagui/toast`) | Inline the two visual components into `lib/toast.tsx`; the host stack already exists | M (164 callers, all 3 products, API unchanged) |
| `gluestack-ui-provider/` (+ `index.web.tsx`, `config.ts`, `script.ts`) | `components/ui/gluestack-ui-provider/*` | 1 (`app/_layout.tsx`) | `TamaguiProvider` (+ `PortalProvider`) | Remove the provider in the final Gluestack step; RN Modal needs no portal | **H** (root of all products) |
| `useGluestackColors`, `useCalendarTheme` | `gluestack-ui-provider/useGluestackColors.ts` | **0 (dead)** | — | Delete | L |
| `OverlayProvider` (direct import) | `app/(app)/_layout.tsx:20` | 1 | `PortalProvider` | Remove after `GlobalSearchModal` moves to `common/Modal` | M |
| Theme bridge `SpendlyUIScope`, `useSpendlyScopeVars` | `components/layout/SpendlyUIScope.tsx`, `theme/gluestackVars.ts` | 3 layouts plus Modal and Dialog | `Theme name=...` | Keep until NativeWind retirement (Phase 5) | M |

### A.3 `components/common/`

| Existing component | File | Direct consumers | Built on today | Proposed Tamagui equivalent | Recommended path | Migration risk |
|---|---|---|---|---|---|---|
| `Modal` (bottom sheet, centred dialog on desktop web; `isOpen`, `onClose`, `title`, `maxHeight`, `density`, `footer`) | `components/common/Modal.tsx` | **77** (E 74, Sh 3) | Gluestack Modal (`useRNModal`), `className`, keyboard and safe-area hooks, `useResponsiveLayout`, `useSpendlyScopeVars`, ToastSheetHost | `Sheet` + `Adapt` → `Dialog` | Keep the API; swap the internals to RN Modal plus Reanimated; keep the SPENDLY-542 vars re-apply and the SPENDLY-753 focus behaviour | **H** (widest overlay; web focus-trap history) |
| `Dialog` (`title`, `description`, `actions[]`, `actionsLayout`, `dismissible`) | `components/common/Dialog.tsx` | **9** (E 6, G 1, O 2) + global host | Gluestack AlertDialog, `ui/Button` | `AlertDialog` | Keep the API; RN Modal internals | H (global, used by Ganesh `seva/[id]`) |
| `ActionMenuSheet` | `components/common/ActionMenuSheet.tsx` | **9** (E 7, O 2) | `common/Modal` | `Sheet` + `ListItem` | Follows `Modal` automatically; icons via AppIcon | M |
| `DateField` | `components/common/DateField.tsx` | **41** (E) | Gluestack FormControl, Lucide, DatePickerPanel | `Input` + `Popover`/`Sheet` | Replace FormControl with the internal `FieldMessage`; keep the panel | M |
| `DatePickerPanel` | `components/common/DatePickerPanel.tsx` | 1 | `ui/Button`, Lucide | `Sheet` | Token and icon restyle | L |
| `DayOfMonthSelect`, `MonthYearSelect` | `components/common/*.tsx` | 1 each | `common/Modal` | `Select` | Icon swap only | L |
| `SheetActions` | `components/common/SheetActions.tsx` | **39** (E) | `ui/Button` | `XStack` + `Button` | Inherits Button | L |
| `SheetBottomInset`, `sheetDensity` | `components/common/*` | 12 / 1 | safe-area, pure TS | — | Keep | L |
| `Amount` | `components/common/Amount.tsx` | **110** (E 106, Sh 1, O 2) | RN Text, AnimatedCounter, settings | `SizableText` | **Keep. Financial display: formatting logic is out of UI scope.** Typography tokens only. | M (financial display) |
| `AnimatedCounter` | `components/common/AnimatedCounter.tsx` | 1 | Reanimated | — | Keep | L |
| `LiabilityAmount` | `components/common/LiabilityAmount.tsx` | 2 | Amount | — | Keep | L |
| `CurrencyPrefix` | `components/common/CurrencyPrefix.tsx` | 21 (E) | Text | — | Keep | L |
| `DebtCard` | `components/common/DebtCard.tsx` | 2 | dashboard primitives, Lucide | `Card` | Icon and token restyle | L |
| `EmptyState` | `components/common/EmptyState.tsx` | **65** (E 64, Sh 1) | Reanimated, Lucide, `ui/Button` | `YStack` + `H4` + `Paragraph` | Icon via AppIcon; restyle | M |
| `EmptyStateIllustration` | `components/common/EmptyStateIllustration.tsx` | 2 | react-native-svg, Reanimated, Lucide | — | Iconoir-style illustration refresh (Expense) | L |
| `ErrorState` | `components/common/ErrorState.tsx` | **60** (E 55, G 3, O 2) | Lucide, `ui/Button` | `YStack` | AppIcon (context keeps Ganesh on Lucide) | **H** (Ganesh-visible) |
| `LoadingState` | `components/common/LoadingState.tsx` | 23 (E) | Skeleton*, ActivityIndicator | `Spinner` | Keep | L |
| `Skeleton` family (Skeleton, Card, ListItem, List, Hero, Chart, Donut) | `components/common/Skeleton.tsx` | **37** (E 25, G 9, Sh 3) | Reanimated shimmer | — (no core skeleton) | Keep; token colours only | M (Ganesh-visible) |
| `SearchBar` | `components/common/SearchBar.tsx` | **27** (E 18, G 9) | Lucide, `withAlpha` | `Input` + icon | AppIcon via context | **H** (Ganesh-visible) |
| `SwipeableRow` (`icon: LucideIcon`) | `components/common/SwipeableRow.tsx` | 1 (ExpenseList) | gesture-handler Swipeable | — | Change the prop type to `AppIconComponent` | L |
| `ListItem` | `components/common/ListItem.tsx` | **0 (dead)** | Pressable | `ListItem` | Delete, or revive as the canonical list row (design decision) | L |
| `SuccessState` + `AnimatedSuccessCheckmark` | `components/common/*` | **0 (dead)** | Reanimated, svg | — | Delete or revive | L |
| `LazyMount` | `components/common/LazyMount.tsx` | 2 | View | — | Keep | L |
| `ReadModelFreshnessBadge` | `components/common/ReadModelFreshnessBadge.tsx` | 10 (E) | inline styles | `Paragraph` | Restyle only; **do not change the freshness logic** (read-model invariant) | L |
| `CelebrationOverlay`, `ConfettiCannon` | `components/common/*` | 1 / 1 (root) | RN Modal, Reanimated | — | Keep | M (global) |
| `OfflineBanner` | `components/common/OfflineBanner.tsx` | 1 (root) | Reanimated, safe-area, Lucide | — | AppIcon via context | M (global) |
| `AppErrorBoundary` | `components/common/AppErrorBoundary.tsx` | 1 (root, twice) | class component | — | Keep | L |
| `SplashAnimationOverlay` | `components/common/SplashAnimationOverlay.tsx` | 1 | Reanimated | — | Keep (Expense splash only; never in Ganesh) | L |
| `WebWidthConstraint` | `components/common/WebWidthConstraint.tsx` | 1 (root) | Platform | — | Keep | L |
| Barrel | `components/common/index.ts` | 2 | — | — | Keep the exports stable | L |

### A.4 Overlay, host and system components outside `ui/` and `common/`

| Existing component | File | Consumers | Proposed Tamagui equivalent | Recommended path | Migration risk |
|---|---|---|---|---|---|
| Toast system (`toast`, `ToastProvider`, `ToastSheetHost`) | `lib/toast.tsx`, `lib/toastHosts.ts` | **164** (G 47, N 6, …) | `@tamagui/toast` | Keep the API; inline the visuals (A.2) | H (all products) |
| `appDialog` imperative API and host | `lib/appDialog.ts`, `providers/AppDialogProvider.tsx` | 54 (E), plus Auth and payment | — | Keep; renders Dialog and ActionMenuSheet | M |
| Global sheet state | `providers/ModalProvider.tsx` | Expense shell | — | Keep (state only) | L |
| `AddActionSheet` | `components/AddActionSheet.tsx` | (app) layout | `Sheet` | Icons via AppIcon (`ICONS` map) | M |
| `GlobalAddModals` | `components/GlobalAddModals.tsx` | (app) layout | — | Follows `Modal` | M |
| `GlobalSearchModal` | `components/search/GlobalSearchModal.tsx` | (app) layout | `Dialog` | Move from raw `ui/modal` to `common/Modal` | M |
| `UpdateAvailableSheet` | `components/UpdateAvailableSheet.tsx` | root (all products) | `Sheet` | Keep RN Modal; restyle under scope | M |
| `SideDrawer`, `MonthDrawer` | `components/*.tsx` | Expense shell | `Sheet position="left"` | Keep; icons via AppIcon | M |
| **45 direct RN `<Modal>` files** (E 41: accounts ×3, ai ×2, analytics ×3, categories ×2, collect, creditCardBills, documents, ExpenseForm, SideDrawer, investments, markets, merchant, onboarding ×2, portfolio ×9, salary, settings, sip ×2, splits ×5, subscriptions, trips ×2; G 2; shared 2) | see audit §12 R8 | 45 | `Sheet`/`Dialog` | Migrate each to `common/Modal` opportunistically, **one per story**, with keyboard and focus regression checks | M |
| `Alert.alert` (about 26 files, mostly Ganesh) | — | — | `AlertDialog` | Out of Expense scope; Ganesh decides | L |

### A.5 Layout, navigation and Expense design-system primitives

| Existing component | File | Consumers | Proposed Tamagui equivalent | Recommended path | Migration risk |
|---|---|---|---|---|---|
| `PageShell`, `PageHeader`, `PageListStateScroll` | `components/layout/*` | 56 / 47 / 13 (Nutrition uses Shell and Header) | `YStack`, `ScrollView` | **Keep** (holds the #307/#308 responsive work); restyle header icons via AppIcon | M (Nutrition-visible) |
| `ResponsiveGrid`, `chrome.ts`, bottom clearance hooks | `components/layout/*` | 1+ | `XStack flexWrap` + media queries | Keep | L |
| `AppBarActions`, `AppBarBrand`, `AuraBackground`, `BottomChromeProvider` | `components/layout/*` | Expense shell | — | Keep; icon swap | L |
| `BottomNav`, `MobileActionDock` | `components/BottomNav.tsx`, `MobileActionDock.tsx` | (app) layout | `Tabs` | Keep GlassSurface; `ICON_MAP` to AppIcon with active and inactive stroke tokens | M (nav identity) |
| `DesktopSidebar`, `TabSwipeArea`, `TabSwipeContext`, `HorizontalSwipeBoundary` | `components/navigation/*` | Expense shell (+1 Ganesh: `FilterChips` uses `HorizontalSwipeBoundary`) | — | Keep; icon swap in the sidebar | L |
| Dashboard primitives (`MetaLabel`, `Pill`, `Tone`, …) | `components/dashboard/primitives.tsx` | **101** (E) | `SizableText`, `Theme` | Keep; token restyle | M |
| `FinancialAmount`, `ProgressIndicator` | `components/dashboard/*` | E (+ `common/DebtCard`) | — | Keep; **no financial logic change** | M |
| `DashboardSkeleton` (dashboard) | `components/dashboard/DashboardSkeleton.tsx` | **41** (E) | — | Keep | L |
| `RangeSegmentedControl` | `components/dashboard/RangeSegmentedControl.tsx` | 1 | `ToggleGroup` | Fold into `ui/SegmentedControl` (optional) | L |

### A.6 Charts

| Existing component | File | Consumers | Proposed (Victory Native XL 42.0.1) | Recommended path | Migration risk |
|---|---|---|---|---|---|
| `BarChart` | `components/charts/BarChart.tsx` | 8 (E) | `CartesianChart` + `Bar` | Keep SVG; token restyle | L |
| `DonutChart` | `components/charts/DonutChart.tsx` | 5 (E) | `PolarChart` + `Pie.Chart innerRadius` | Keep SVG | L |
| `SpendingCurveChart` | `components/charts/SpendingCurveChart.tsx` | 5 (E) | `CartesianChart` + `Line` + `Area` | Keep SVG | L |
| `DistributionBar` | `components/charts/DistributionBar.tsx` | 1 | `HorizontalStackedBar` | Keep | L |
| `AllocationDonut`, `Sparkline` | `components/portfolio/PortfolioCharts.tsx` | 1 | `Pie`, `Line` | Keep | L |
| `StockChartPlot` (line + candlestick + volume) | `components/portfolio/stockChart/StockChartPlot.tsx` | 1 (via `StockChartCard`: InstrumentSheet, HoldingDetailModal) | `CartesianChart` + `Candlestick` + `Bar` + `useChartTransformState` | **Pilot candidate**: `.native.tsx` Victory version; web keeps SVG | M (native Skia) |
| `SpendingHeatmapCard` | `components/dashboard/SpendingHeatmapCard.tsx` | 1 | **none (Victory has no heatmap)** | Keep Views | L |
| `ProgressRing` | `components/budgets/BudgetParts.tsx` | Budget screens | — | Keep | L |
| `SimpleBarChart`, `MacroProgressBar` | `components/nutrition/*` | Nutrition | — | **Out of scope** (Nutrition) | — |

### A.7 Out of scope (listed for isolation only; do not migrate)

| Kit | Location | Consumers | Note |
|---|---|---|---|
| Ganesh UI kit (Section, StatTile, DataRow, Money, FilterChips, StatusBadge, LedgerRow, FundHero, GaneshHeader, ListStateView, NavRow, Avatar, GaneshMark, ArchFrame, PandalHero, GaneshEmptyState, GaneshIconTile, SevaGlyph, StatStrip, …) | `components/ganesh/ui/*`, `components/ganesh/*`, `components/ganesh/chrome/*` | 94 Ganesh files import `@/components/ganesh/ui` | Governed by the Ganesh rules in `CLAUDE.md`. Uses Lucide (86 files) and its own tokens. Stays on Lucide and the current primitives unless a Ganesh story says otherwise. |
| Ganesh tab bar | `components/ganesh/GaneshTabBar.tsx` | Ganesh layout | `LucideIcon`-typed `TABS` |
| Nutrition kit (ChipSelect, NutritionTabBar, NutritionValue, Meal, Water and Workout cards) | `components/nutrition/*` | Nutrition | Uses the `components/ui` barrel (Button, Card, Input); stays on default rendering |

---

## B. Lucide → Iconoir icon mapping (all 219 icons)

- **Method.** Every Lucide icon imported anywhere in the repo, with file counts and products, is listed below. **Every proposed Iconoir name was checked by script against the published `iconoir-react-native@7.12.2` `dist/index.d.ts` export list (1,671 names); 0 invented names.**
- **"—"** means there is no equivalent, so a custom SVG in `components/icons/custom/` or a design decision is needed.
- **Solid variants** use the `…Solid` suffix (e.g. `StarSolid`).
- **Match quality:**
  - **Exact**: same metaphor and glyph.
  - **Close**: same metaphor, minor glyph difference.
  - **Approx**: different metaphor, acceptable.
  - **Gap**: none.

**Scope.** Only rows used by **E** (and shared **S**, through the context default) are migrated in Phase 3. Rows used only by **G** or **N** are listed for completeness and stay on Lucide.

**Before Phase 3, merge these duplicate Lucide names to one semantic key each:**
- AlertTriangle/TriangleAlert
- Home/HomeIcon/House
- CheckCircle/CheckCircle2
- Pencil/Edit3/SquarePen
- Image/ImageIcon
- Settings/Settings2
- BarChart3/LineChart/ChartLine

| # | Lucide icon | Files | Products | Proposed Iconoir icon | Match quality | Notes |
|---|---|---|---|---|---|---|
| 1 | `ChevronRight` | 95 | E N G S | `NavArrowRight` | Exact |  |
| 2 | `X` | 52 | E N G S | `Xmark` | Exact |  |
| 3 | `Plus` | 50 | E N G S | `Plus` | Exact |  |
| 4 | `Wallet` | 42 | E G S | `Wallet` | Exact |  |
| 5 | `TrendingUp` | 39 | E S | `GraphUp` | Close | Iconoir has no plain zig-zag arrow; GraphUp is the trend line with arrow |
| 6 | `Sparkles` | 31 | E N G S | `Sparks` | Exact |  |
| 7 | `Trash2` | 31 | E N G | `Trash` | Close | Lid style differs slightly; Bin is the alternative |
| 8 | `ArrowUpRight` | 29 | E G | `ArrowUpRight` | Exact |  |
| 9 | `Check` | 28 | E G | `Check` | Exact |  |
| 10 | `CreditCard` | 27 | E S | `CreditCard` | Exact |  |
| 11 | `Landmark` | 27 | E G S | `Bank` | Exact | Same columned-building metaphor |
| 12 | `Users` | 26 | E G S | `Group` | Exact |  |
| 13 | `AlertTriangle` | 25 | E G S | `WarningTriangle` | Exact | Merge with TriangleAlert |
| 14 | `Calendar` | 24 | E G | `Calendar` | Exact |  |
| 15 | `Receipt` | 22 | E G S | `Page` | Gap | No receipt glyph in Iconoir; Page is a weak stand-in. Keep a custom SVG receipt in components/icons/custom |
| 16 | `Pencil` | 21 | E | `EditPencil` | Exact | Merge with Edit3 and SquarePen |
| 17 | `ArrowDownLeft` | 20 | E G | `ArrowDownLeft` | Exact |  |
| 18 | `CheckCircle2` | 18 | E S | `CheckCircle` | Exact | Merge with CheckCircle |
| 19 | `Scale` | 16 | E N | `Weight` | Approx | Nutrition uses it as a body-weight scale (Weight is a good fit); Expense decisions use it as balance-of-options, which has no Iconoir match. Use custom SVG for the balance meaning |
| 20 | `BarChart3` | 15 | E S | `StatsReport` | Approx | Iconoir has no plain bar-chart glyph; StatsReport or ReportColumns. Merge with other chart icons |
| 21 | `CalendarDays` | 15 | E G S | `Calendar` | Close | No day-grid variant; plain Calendar |
| 22 | `ChevronDown` | 15 | E G S | `NavArrowDown` | Exact |  |
| 23 | `ChevronLeft` | 15 | E N S | `NavArrowLeft` | Exact |  |
| 24 | `Info` | 15 | E G S | `InfoCircle` | Exact |  |
| 25 | `Target` | 15 | E S | — (none) | Gap | No target/bullseye. Custom SVG (goals feature identity). Note Iconoir has no Crosshair either in the searched list |
| 26 | `ArrowLeft` | 14 | E N G | `ArrowLeft` | Exact |  |
| 27 | `TrendingDown` | 14 | E | `GraphDown` | Close | Pairs with GraphUp |
| 28 | `FileText` | 13 | E | `Page` | Close |  |
| 29 | `Lightbulb` | 13 | E S | `LightBulb` | Exact | Casing differs: LightBulb |
| 30 | `PiggyBank` | 13 | E | `PiggyBank` | Exact |  |
| 31 | `Flame` | 12 | E N G | `FireFlame` | Exact | Ganesh uses Flame for diya/aarti identity; review in Ganesh visual QA |
| 32 | `Lock` | 12 | E G S A | `Lock` | Exact |  |
| 33 | `Repeat` | 12 | E G S | `Repeat` | Exact |  |
| 34 | `RotateCcw` | 12 | E | `Undo` | Close | Undo arc; also RefreshDouble |
| 35 | `SlidersHorizontal` | 12 | E G | `ControlSlider` | Close | Verify glyph orientation; Filter is the fallback |
| 36 | `Gift` | 11 | E G | `Gift` | Exact |  |
| 37 | `HandCoins` | 11 | E G S | `HandCash` | Close | Hand with cash instead of coins |
| 38 | `RefreshCw` | 11 | E G S | `Refresh` | Exact |  |
| 39 | `AlertCircle` | 10 | E S | `WarningCircle` | Exact |  |
| 40 | `ArrowDownRight` | 10 | E | `ArrowDownRight` | Exact |  |
| 41 | `ArrowRight` | 10 | E | `ArrowRight` | Exact |  |
| 42 | `Bell` | 10 | E G | `Bell` | Exact |  |
| 43 | `Package` | 10 | E G | `Package` | Exact |  |
| 44 | `ArrowLeftRight` | 9 | E N | `DataTransferBoth` | Approx | Transfer arrows read as data transfer; alternative ArrowSeparate. Consider custom SVG for money transfer |
| 45 | `Banknote` | 9 | E | `Cash` | Exact |  |
| 46 | `CalendarClock` | 9 | E | `Calendar` | Approx | No calendar+clock combo; Calendar or CalendarRotate for recurring |
| 47 | `FlaskConical` | 9 | E | `Flask` | Exact | What-If feature identity |
| 48 | `Shield` | 9 | E G | `Shield` | Exact |  |
| 49 | `WifiOff` | 9 | E G S | `WifiOff` | Exact |  |
| 50 | `Building2` | 8 | E G | `Building` | Exact |  |
| 51 | `Clock` | 8 | E G | `Clock` | Exact |  |
| 52 | `Eye` | 8 | E A | `Eye` | Exact |  |
| 53 | `History` | 8 | E G | `ClockRotateRight` | Exact |  |
| 54 | `Home` | 8 | E G | `Home` | Exact | Merge with HomeIcon/House |
| 55 | `Activity` | 7 | E N | `Activity` | Exact |  |
| 56 | `Download` | 7 | E | `Download` | Exact |  |
| 57 | `Search` | 7 | E G S | `Search` | Exact |  |
| 58 | `Trophy` | 7 | E G S | `Trophy` | Exact |  |
| 59 | `User` | 7 | E N G | `User` | Exact |  |
| 60 | `EyeOff` | 6 | E A | `EyeClosed` | Close | Closed-eye metaphor instead of slashed eye |
| 61 | `Hourglass` | 6 | E | `Hourglass` | Exact |  |
| 62 | `IndianRupee` | 6 | E G | — (none) | Gap | No rupee glyph in Iconoir (it has Dollar/Euro/Pound/Yen only). Custom SVG required; this is a product-identity icon for an INR app |
| 63 | `Minus` | 6 | E | `Minus` | Exact |  |
| 64 | `MoreHorizontal` | 6 | E | `MoreHoriz` | Exact |  |
| 65 | `PieChart` | 6 | E N | — (none) | Gap | No pie/donut glyph. Custom SVG, or use StatsReport |
| 66 | `ReceiptText` | 6 | E | `Page` | Gap | See Receipt; custom SVG |
| 67 | `ShieldCheck` | 6 | E G S | `ShieldCheck` | Exact |  |
| 68 | `UtensilsCrossed` | 6 | G | `Cutlery` | Exact | Ganesh prasadam identity |
| 69 | `ArrowDown` | 5 | E | `ArrowDown` | Exact |  |
| 70 | `ArrowUp` | 5 | E | `ArrowUp` | Exact |  |
| 71 | `FileSpreadsheet` | 5 | E | `Page` | Approx | No spreadsheet glyph; ReportColumns is an alternative |
| 72 | `LineChart` | 5 | E | `GraphUp` | Approx | Merge with ChartLine |
| 73 | `MapPin` | 5 | E G | `MapPin` | Exact |  |
| 74 | `Plane` | 5 | E S | `Airplane` | Exact |  |
| 75 | `Share2` | 5 | E | `ShareAndroid` | Exact | Platform choice: ShareIos on iOS |
| 76 | `Smartphone` | 5 | E G | `SmartphoneDevice` | Exact |  |
| 77 | `Tag` | 5 | E | `Label` | Close |  |
| 78 | `Archive` | 4 | E | `Archive` | Exact |  |
| 79 | `ArrowUpDown` | 4 | E | `Sort` | Close |  |
| 80 | `BellRing` | 4 | E | `BellNotification` | Close |  |
| 81 | `ChevronUp` | 4 | E | `NavArrowUp` | Exact |  |
| 82 | `CloudOff` | 4 | E | `CloudDesync` | Close |  |
| 83 | `HelpCircle` | 4 | E | `HelpCircle` | Exact |  |
| 84 | `IdCard` | 4 | E | — (none) | Gap | No ID-card glyph found (searched Id, Passport). Custom SVG or UserSquare |
| 85 | `Layers` | 4 | E | — (none) | Gap | No layers/stack glyph (searched Layer, Stack). Custom SVG or ViewGrid |
| 86 | `LayoutGrid` | 4 | E | `ViewGrid` | Exact |  |
| 87 | `ListChecks` | 4 | E | `TaskList` | Exact |  |
| 88 | `Play` | 4 | E G | `Play` | Exact |  |
| 89 | `Store` | 4 | E | `Shop` | Exact |  |
| 90 | `Ticket` | 4 | G | — (none) | Gap | No ticket/coupon glyph. Ganesh Token Laddu identity; custom SVG |
| 91 | `TriangleAlert` | 4 | E G | `WarningTriangle` | Exact | Merge with AlertTriangle |
| 92 | `UserPlus` | 4 | G | `UserPlus` | Exact |  |
| 93 | `Briefcase` | 3 | E | `Suitcase` | Close |  |
| 94 | `Calculator` | 3 | E | `Calculator` | Exact |  |
| 95 | `CalendarRange` | 3 | E | `Calendar` | Approx |  |
| 96 | `ChartCandlestick` | 3 | E | `CandlestickChart` | Exact |  |
| 97 | `ExternalLink` | 3 | E | `OpenNewWindow` | Exact |  |
| 98 | `Filter` | 3 | E | `Filter` | Exact |  |
| 99 | `Flower2` | 3 | E S | `Flower` | Exact |  |
| 100 | `FolderLock` | 3 | E S | `Folder` | Approx | No locked-folder; Folder or BookLock |
| 101 | `Link2` | 3 | E | `Link` | Exact |  |
| 102 | `LogOut` | 3 | E N G | `LogOut` | Exact |  |
| 103 | `Mail` | 3 | G A | `Mail` | Exact |  |
| 104 | `MoreVertical` | 3 | E S | `MoreVert` | Exact |  |
| 105 | `Palette` | 3 | E | `Palette` | Exact |  |
| 106 | `Paperclip` | 3 | E | `Attachment` | Exact |  |
| 107 | `Percent` | 3 | E | `Percentage` | Exact |  |
| 108 | `Phone` | 3 | G | `Phone` | Exact |  |
| 109 | `Pin` | 3 | E | `Pin` | Exact |  |
| 110 | `ReceiptIndianRupee` | 3 | E | — (none) | Gap | Custom SVG (receipt + rupee) |
| 111 | `Settings` | 3 | E | `Settings` | Exact | Merge with Settings2 |
| 112 | `ShoppingBag` | 3 | E | `ShoppingBag` | Exact |  |
| 113 | `Sprout` | 3 | E G S | `Leaf` | Approx | No sprout/seedling; Leaf |
| 114 | `XCircle` | 3 | E S | `XmarkCircle` | Exact |  |
| 115 | `Apple` | 2 | E | `Apple` | Exact |  |
| 116 | `ArrowDownToLine` | 2 | E | `Download` | Close |  |
| 117 | `ArrowRightLeft` | 2 | E | `DataTransferBoth` | Approx | See ArrowLeftRight |
| 118 | `BadgeCheck` | 2 | E | `BadgeCheck` | Exact |  |
| 119 | `Ban` | 2 | E | `Prohibition` | Exact |  |
| 120 | `Bot` | 2 | E | `Cpu` | Approx | No robot glyph; Brain or Cpu for AI assistant |
| 121 | `Building` | 2 | E | `Building` | Exact |  |
| 122 | `Camera` | 2 | E | `Camera` | Exact |  |
| 123 | `Car` | 2 | E | `Car` | Exact |  |
| 124 | `CheckCircle` | 2 | E S | `CheckCircle` | Exact |  |
| 125 | `Coins` | 2 | E S | `Coins` | Exact |  |
| 126 | `Compass` | 2 | E | `Compass` | Exact |  |
| 127 | `FolderPlus` | 2 | E | `FolderPlus` | Exact |  |
| 128 | `FolderTree` | 2 | E | `Folder` | Approx |  |
| 129 | `GraduationCap` | 2 | E | `GraduationCap` | Exact |  |
| 130 | `House` | 2 | E | `Home` | Exact |  |
| 131 | `Image` | 2 | E | `MediaImage` | Exact | Merge with ImageIcon |
| 132 | `ImageIcon` | 2 | E | `MediaImage` | Exact |  |
| 133 | `Inbox` | 2 | G | — (none) | Gap | No inbox/tray glyph found; MailIn is the closest |
| 134 | `ListFilter` | 2 | E | `FilterList` | Exact |  |
| 135 | `ListOrdered` | 2 | E | `NumberedListLeft` | Exact |  |
| 136 | `Pause` | 2 | E | `Pause` | Exact |  |
| 137 | `PlusCircle` | 2 | E | `PlusCircle` | Exact |  |
| 138 | `ScanBarcode` | 2 | N | `ScanBarcode` | Exact |  |
| 139 | `ScanLine` | 2 | E N | `Scanning` | Close |  |
| 140 | `ShieldAlert` | 2 | E | `ShieldAlert` | Exact |  |
| 141 | `Star` | 2 | E | `Star` | Exact | Uses fill when favourite: use StarSolid |
| 142 | `Sunrise` | 2 | E G | `SunLight` | Approx | No sunrise/sunset; Ganesh prasadam morning/evening sessions. Custom SVG recommended |
| 143 | `Sunset` | 2 | E G | `HalfMoon` | Approx | See Sunrise |
| 144 | `UserRound` | 2 | E | `UserCircle` | Close |  |
| 145 | `Wand2` | 2 | E | `MagicWand` | Exact |  |
| 146 | `ArchiveRestore` | 1 | E | `DatabaseRestore` | Approx |  |
| 147 | `ArrowDownWideNarrow` | 1 | E | `SortDown` | Exact |  |
| 148 | `ArrowUpFromLine` | 1 | E | `ArrowsUpFromLine` | Exact |  |
| 149 | `ArrowUpNarrowWide` | 1 | E | `SortUp` | Exact |  |
| 150 | `Award` | 1 | E | `Medal` | Close |  |
| 151 | `Baby` | 1 | E | — (none) | Gap | Category glyph; no baby icon. Fallback Emoji or custom |
| 152 | `BadgePercent` | 1 | E | `PercentageCircle` | Close |  |
| 153 | `Bookmark` | 1 | E | `Bookmark` | Exact |  |
| 154 | `BookmarkPlus` | 1 | E | `BookmarkBook` | Approx | No bookmark-plus; Bookmark + Plus composition or Bookmark |
| 155 | `Brush` | 1 | G | `DesignPencil` | Approx | No brush; ColorFilter/DesignPencil |
| 156 | `CalendarPlus` | 1 | G | `CalendarPlus` | Exact |  |
| 157 | `CalendarSync` | 1 | E | `CalendarRotate` | Close |  |
| 158 | `ChartLine` | 1 | E | `GraphUp` | Approx |  |
| 159 | `Circle` | 1 | E | `Circle` | Exact |  |
| 160 | `CircleDot` | 1 | E | — (none) | Gap | Not confirmed; verify (radio-style). Custom or Circle |
| 161 | `CircleSlash` | 1 | E | `Prohibition` | Close |  |
| 162 | `CircleStop` | 1 | G | — (none) | Gap | No stop glyph found (only BusStop). Use XmarkCircle or custom |
| 163 | `Clapperboard` | 1 | E | `Movie` | Close |  |
| 164 | `ClipboardCheck` | 1 | G | `ClipboardCheck` | Exact |  |
| 165 | `ClipboardList` | 1 | G | `PasteClipboard` | Approx |  |
| 166 | `Clock3` | 1 | E | `Clock` | Exact |  |
| 167 | `Copy` | 1 | E | `Copy` | Exact |  |
| 168 | `CornerDownLeft` | 1 | E | — (none) | Gap | Return/enter arrow not found; Reply is closest |
| 169 | `Delete` | 1 | E | — (none) | Gap | Backspace key glyph not found; Erase is closest |
| 170 | `DollarSign` | 1 | E | `Dollar` | Exact |  |
| 171 | `Droplet` | 1 | N | `Droplet` | Exact |  |
| 172 | `Droplets` | 1 | N | `Droplet` | Close |  |
| 173 | `Edit3` | 1 | E | `EditPencil` | Exact |  |
| 174 | `FileBarChart` | 1 | G | `StatsReport` | Close |  |
| 175 | `FileDown` | 1 | G | `PageDown` | Close |  |
| 176 | `FilePlus2` | 1 | E | `PagePlus` | Exact |  |
| 177 | `FileQuestion` | 1 | E | — (none) | Gap | No page+question; Page or ShieldQuestion |
| 178 | `FileUp` | 1 | E | `PageUp` | Close |  |
| 179 | `Fingerprint` | 1 | E | `Fingerprint` | Exact |  |
| 180 | `Flag` | 1 | E | `TriangleFlag` | Close |  |
| 181 | `FolderOpen` | 1 | E | `Folder` | Approx |  |
| 182 | `Gauge` | 1 | E | `DashboardSpeed` | Exact |  |
| 183 | `GitMerge` | 1 | E | `GitMerge` | Exact |  |
| 184 | `Globe` | 1 | E | `Globe` | Exact |  |
| 185 | `HandHeart` | 1 | G | `Donate` | Exact | Ganesh contribution identity |
| 186 | `HandPlatter` | 1 | G | — (none) | Gap | Prasadam serving; custom SVG or Cutlery |
| 187 | `Hash` | 1 | E | `Hashtag` | Exact |  |
| 188 | `Heart` | 1 | E | `Heart` | Exact |  |
| 189 | `HeartPulse` | 1 | E | `Healthcare` | Close |  |
| 190 | `Laptop` | 1 | E | `Laptop` | Exact |  |
| 191 | `Leaf` | 1 | N | `Leaf` | Exact |  |
| 192 | `Menu` | 1 | E | `Menu` | Exact |  |
| 193 | `MinusCircle` | 1 | E | `MinusCircle` | Exact |  |
| 194 | `Moon` | 1 | E | `HalfMoon` | Exact |  |
| 195 | `Music` | 1 | G | `MusicDoubleNote` | Exact |  |
| 196 | `NotebookPen` | 1 | E | `Journal` | Close |  |
| 197 | `PartyPopper` | 1 | E | — (none) | Gap | No party glyph; Sparks or custom |
| 198 | `PawPrint` | 1 | E | — (none) | Gap | Category glyph; no paw. Fallback Emoji or custom |
| 199 | `PinOff` | 1 | E | `PinSlash` | Exact |  |
| 200 | `Printer` | 1 | E | `Printer` | Exact |  |
| 201 | `Rocket` | 1 | E | `Rocket` | Exact |  |
| 202 | `Scissors` | 1 | E | `Scissor` | Exact |  |
| 203 | `Send` | 1 | E | `Send` | Exact |  |
| 204 | `Settings2` | 1 | G | `Settings` | Close |  |
| 205 | `ShoppingCart` | 1 | E | `Cart` | Exact |  |
| 206 | `Sigma` | 1 | E | `SigmaFunction` | Exact |  |
| 207 | `SquarePen` | 1 | E | `EditPencil` | Close |  |
| 208 | `Sun` | 1 | E | `SunLight` | Exact |  |
| 209 | `Undo2` | 1 | E | `Undo` | Exact |  |
| 210 | `Unlink` | 1 | E | `LinkSlash` | Exact |  |
| 211 | `Upload` | 1 | E | `Upload` | Exact |  |
| 212 | `UploadCloud` | 1 | E | `CloudUpload` | Exact |  |
| 213 | `UserMinus` | 1 | E | — (none) | Gap | No UserMinus (UserXmark exists) |
| 214 | `Utensils` | 1 | E | `Cutlery` | Exact |  |
| 215 | `Waves` | 1 | G | `SeaWaves` | Exact |  |
| 216 | `Wrench` | 1 | E | `Wrench` | Exact |  |
| 217 | `Zap` | 1 | E | `Flash` | Exact |  |
| 218 | `ZoomIn` | 1 | E | `ZoomIn` | Exact |  |
| 219 | `ZoomOut` | 1 | E | `ZoomOut` | Exact |  |

**Totals:** 219 icons. Exact 148 (1,054 file-refs), Close 31 (193), Approx 20 (84), Gap 20 (82).
