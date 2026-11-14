# UI Modernization — Phase 0 Architecture Audit

| | |
|---|---|
| Date | 2026-11-14 |
| Scope | Analysis only. No packages installed, no source/config/theme changes. |
| Branch at audit | `main` @ `64b853a1` (v5.3.2 build 141). Pre-existing uncommitted changes left untouched: `shared/utils/__snapshots__/financialBaseline.test.ts.snap` (M), `docs/Spendly_Save_Goals_FRD_v1.0(1).md` (??). |
| Companion | [COMPONENT_MIGRATION_MATRIX.md](COMPONENT_MIGRATION_MATRIX.md) |

**Evidence labels used throughout**

- **VERIFIED-LOCAL** — read from this repo or `node_modules/*/package.json`.
- **VERIFIED-DOCS** — read from official docs, the npm registry, or published package files (URL given).
- **INFERRED** — derived from package file layout or code reading, not executed.
- **ASSUMED** — not verified; needs a spike.

Nothing in this document was proven by building or running the app with a new library. Every "compatible" claim below is a static reading.

---

## 0. Executive summary

1. **Gluestack is a thin layer and easy to replace.** 7 vendored primitives in `components/ui/<lowercase>/` sit behind 6 app wrappers: `ui/Button`, `ui/Input`, `ui/Card`, `common/Modal`, `common/Dialog` and `common/DateField`. Only 11 files import `@gluestack-ui`. More than 95% of the UI is React Native `StyleSheet` plus `useTheme()` tokens, not Gluestack or NativeWind. Only 14 files use `className`.
2. **Tamagui 3.3.3 is blocked by this repo's Metro configuration.**
   - `metro.config.js:14` sets `unstable_enablePackageExports = false` for Firebase Auth.
   - `tamagui@3.3.3`'s native entry calls `require("@tamagui/core/theme-update")`. That path exists only as an `exports` subpath; `@tamagui/core`'s `files` list has no `theme-update` root shim. VERIFIED-DOCS from the package files on unpkg.
   - With exports disabled, Metro should fail to resolve `tamagui` (INFERRED).
   - Tamagui would also be a **third** styling system, next to StyleSheet/tokens and NativeWind.
   - **Recommendation:** do not adopt Tamagui as the primary system until a time-boxed spike (Phase 1) proves it resolves, builds and renders on Android and web for each product. The fallback (§13) gets the same visual result with less risk.
3. **Iconoir is a good fit, with work.**
   - `iconoir-react-native@7.12.2` peers are satisfied: react 18 or 19, RN ≥0.78, react-native-svg ^15.12.
   - The root import resolves through `main`. The `/regular` and `/solid` subpaths do **not** resolve with exports off.
   - Of 219 Lucide icons, **148 match exactly, 31 closely, 20 approximately, and 20 have no equivalent**. The missing ones include identity icons: **IndianRupee, Receipt, Target, PieChart, Ticket, IdCard**. These need custom SVGs drawn in Iconoir's style.
   - No Lucide names are stored in Firestore or Supabase, so **no data migration** is needed.
4. **Victory Native XL** works on paper.
   - Pair `victory-native@42.0.1` with `@shopify/react-native-skia@2.6.2`, the SDK 57 bundled version. **Not 43.x**, which needs the renamed `react-native-skia` ≥2.15.1.
   - It adds a native Skia binary and **about 2.9 MB of gzipped CanvasKit WASM on web**, plus a `WithSkiaWeb` loading gate.
   - The repo already has hand-built SVG line, area, bar, donut, **candlestick** and **heatmap** charts. Victory has no heatmap.
   - **Recommendation:** adopt selectively (a pilot on the portfolio performance chart, native first), not as a wholesale replacement.
5. **Expo UI** (`@expo/ui` 57.0.9 is already installed, transitively through expo-router).
   - The `swift-ui` and `jetpack-compose` subpaths resolve.
   - The universal root import and `community/*` most likely do not resolve with exports off (INFERRED).
   - Platform components have no web version.
   - **Recommendation:** no adoption in the modernization critical path. Re-evaluate for Android-only native date/time pickers later.
6. **Already present, keep:**
   - Reanimated 4.5.1, Gesture Handler 2.32 and Worklets 0.10.1 are retained unchanged and are SDK 57 pinned.
   - React Hook Form 7.84 and `@hookform/resolvers` 5.7 are **installed but unused**. Zod 4.4 is used only in `shared/features/*/schemas`. Adopt them incrementally for rewritten forms.
   - Zustand 5 is declared with zero imports.
7. **Product isolation is the main risk.**
   - `ui/Button` (228 files) and `ui/Input` (127) are used by **all three products**. Ganesh alone has 55 Button and 37 Input consumers.
   - `common/ErrorState`, `SearchBar` and `Skeleton` are used by Ganesh.
   - Ganesh uses Lucide in 86 files, Nutrition in 10.
   - Any shared wrapper change changes Ganesh and Nutrition unless it is scoped. §11 proposes scoping through an Expense-only `SpendlyDesignScope` (icon set plus primitive variant) mounted in `app/(app)/_layout.tsx`.

---

## 1. Existing architecture

### 1.1 Platform and runtime (VERIFIED-LOCAL)

| Item | Value |
|---|---|
| Expo SDK | 57.0.10 (`expo`, `expo-router` 57.0.10) |
| React Native | 0.86.2, New Architecture on (`android/gradle.properties:38 newArchEnabled=true`), Hermes on, edge-to-edge on |
| React / React DOM | 19.2.3 |
| react-native-web | 0.21.2 |
| Metro | 0.84.4, `unstable_enablePackageExports = false` (needed for the Firebase Auth `react-native` field) |
| Babel | `babel-preset-expo` with `jsxImportSource: 'nativewind'`, plus `nativewind/babel` and `react-native-reanimated/plugin` |
| TypeScript | ~6.0.3 |
| Web | `web.bundler: metro`, `web.output: single`, `experiments.typedRoutes: true`; no `reactCompiler` |
| Lockfile | `package-lock.json`, lockfileVersion 3 |
| Product selection | `EXPO_PUBLIC_PRODUCT` = expense, nutrition, ganesh or landing (web). Metro `blockList` excludes the other products' route groups. `app.config.js` merges `products/<p>.json`. Unset means the combined build. |

### 1.2 Provider tree (root `app/_layout.tsx`, shared by all products)

`GestureHandlerRootView` → `AppErrorBoundary` → `SafeAreaProvider` → `QueryClientProvider` → Network → Auth → SystemSettings → UserDoc → Workspace → **`AppThemeProvider`** → **`GluestackUIProvider mode="system"`** → Settings → PrivacyPin → Localization → Celebration → Toast (`lib/toast`) → **`AppDialogProvider`** → RootNavigator.

`lib/pressableStyleFix.ts` is imported first. It shims NativeWind's css-interop so function-form Pressable `style` works; about 230 call sites depend on that.

**Product layouts**

- `app/(app)/_layout.tsx` (Expense): `ThemeOverride(expensePalette)`, then `SpendlyUIScope` (Gluestack CSS variables from the theme), then domain providers, then `GlassBlurScope`, then Gluestack `OverlayProvider`.
- `app/(ganesh)/_layout.tsx` and `(ganesh-auth)`: `GaneshThemeProvider`, which re-provides `ThemeContext` with the Ganesh palette.
- `app/(nutrition)/_layout.tsx`: `useTheme()` only (base light or dark plus accent).

### 1.3 Styling reality

| Product | Files with `StyleSheet.create` | Files with `className=` | Files with Lucide |
|---|---|---|---|
| Expense | 358 | 1 (`components/search/GlobalSearchModal.tsx`) | 322 |
| Ganesh | 101 | 0 | 86 |
| Nutrition | 13 | 0 | 10 |
| Shared (ui, common, layout, lib, …) | 39 | 13 | 16 (+1 in `app/(auth)/login.tsx`) |

**Conclusion:** the de facto design system is **`theme/tokens.ts` plus `useTheme()`/`useSurfaces()`/`withAlpha()` plus StyleSheet**. NativeWind exists only to style the vendored Gluestack primitives.

---

## 2. Dependency inventory (UI-related)

All versions are VERIFIED-LOCAL from `node_modules/*/package.json`. Shared means used by more than one product.

| Dependency | Installed | Purpose | Usage (files) | Key configuration | Shared? | Verdict |
|---|---|---|---|---|---|---|
| expo | 57.0.10 | Platform | — | `app.json`, `app.config.js`, `products/*.json` | All | **Retain** |
| react-native | 0.86.2 | Runtime | — | New Architecture, Hermes | All | **Retain** |
| react / react-dom | 19.2.3 | — | — | — | All | **Retain** |
| react-native-web | 0.21.2 | Web target | — | Metro web bundler | All | **Retain** |
| expo-router | 57.0.10 | Routing | All screens | typedRoutes; per-product route groups | All | **Retain**. Also pulls in `@expo/ui`, `expo-symbols` and `expo-glass-effect` |
| @gluestack-ui/core | 5.0.15 | Primitives: Button, Input, FormControl, Modal, AlertDialog, Toast, Overlay | 9 files | `gluestack-ui.config.json` (CLI target only) | All, through root provider and Button/Input | **Replace** (internals of the wrappers only) |
| @gluestack-ui/utils | 5.0.6 | `tva`, `withStyleContext`, nativewind-utils | Same 9 files | — | All | **Replace** together with core |
| nativewind | 4.2.6 | `className` styling for the Gluestack primitives | 14 files with `className`, 10 importing `nativewind` | babel `jsxImportSource`, `withNativeWind` in Metro, `nativewind-env.d.ts` | All (the JSX transform is global) | **Retain for now; retire last.** It affects every JSX element through the css-interop wrapper. Removal needs `pressableStyleFix` reviewed. |
| react-native-css-interop | 0.2.6 (transitive, patched) | NativeWind runtime | Global | `patches/react-native-css-interop+0.2.6.patch` | All | Retire with NativeWind |
| tailwindcss | 3.4.19 | NativeWind compiler | `tailwind.config.js`, `globals.css` | `darkMode: media`, `important: html`, CSS-variable colours, safelist | All | Retire with NativeWind |
| react-native-reanimated | 4.5.1 | Animations | 37 files (16 E, 4 G, 0 N, 17 shared) | babel plugin; `theme/motion.ts` tokens | All | **Retain** |
| react-native-worklets | 0.10.1 | Reanimated 4 runtime | — | — | All | **Retain** |
| react-native-gesture-handler | 2.32.0 | Swipe rows, tab swipe, document viewers | 7 files | `GestureHandlerRootView` outermost in `app/_layout.tsx` | E plus shared | **Retain** |
| react-native-svg | 15.15.4 | Lucide, all charts, illustrations | 13 direct, plus every icon | — | All | **Retain** (Iconoir needs ^15.12) |
| expo-blur | 57.0.3 | Glass bottom nav | 1 (`components/ui/GlassSurface.tsx`) | `GlassBlurScope`/`Target` in the (app) layout | E | **Retain** |
| expo-linear-gradient | 57.0.1 | Hero and card gradients | 15 (13 E) | — | E | **Retain** |
| react-native-safe-area-context | 5.7.0 | Insets | 42 (25 E, 5 G, 1 N, 11 shared) | `SafeAreaProvider` at root | All | **Retain** |
| react-native-screens | 4.26.2 | Native stack | — | — | All | **Retain** |
| lucide-react-native | 1.28.0 | Icons: 219 distinct, 435 files | 322 E, 86 G, 10 N, 17 shared | none | All | **Replace for Expense only** (§6, §11). Ganesh and Nutrition keep Lucide until they decide otherwise. |
| expo-symbols | 57.0.1 | SF Symbols | **0 imports** | — | — | Keep (expo-router depends on it); do not adopt |
| @expo/ui | 57.0.9 (transitive) | Native SwiftUI/Compose controls | **0 imports** | — | — | Do not adopt now (§8) |
| expo-image | 57.0.5 | Hero backgrounds, documents | 4 E | — | E | **Retain** |
| expo-haptics | 57.0.1 | Haptics via `lib/haptics.ts` | 1 wrapper | — | All | **Retain** |
| @shopify/flash-list | 2.0.2 | Lists | 39 (27 E, 12 G) | — | E, G | **Retain** |
| react-hook-form / @hookform/resolvers | 7.84.0 / 5.7.1 | Forms | **0 imports** | — | — | **Adopt incrementally** for rewritten forms |
| zod | 4.4.3 | Schemas | 4 (`shared/features/{epf,portfolio,salary,sip}/schemas`) | — | shared | **Retain and extend** |
| zustand | 5.0.14 | State | **0 imports** | — | — | Retain (not in UI scope) |
| @tanstack/react-query | 5.101.4 | Market data | 7 | `QueryClientProvider` at root | shared | **Retain** |
| @expo-google-fonts/inter | 0.4.2 | Inter 400–700 | `app/_layout.tsx` `useFonts` | `theme/tokens.ts` `fontFamily` | All | **Retain** |
| Chart libraries | none | — | Charts are hand-built on react-native-svg or Views (§9) | — | — | — |
| Bottom-sheet libraries | none | — | No `@gorhom/bottom-sheet`, `react-native-modal`, picker or popover packages | — | — | — |

**Low-severity findings worth noting:**
- `tailwind.config.js` references the Andika and Outfit font families, which are not installed.
- Dead code:
  - `components/ui/DashboardSkeleton.tsx` (0 consumers; the real one is `components/dashboard/DashboardSkeleton.tsx`)
  - `common/ListItem.tsx`
  - `common/SuccessState.tsx` and `AnimatedSuccessCheckmark`
  - `gluestack-ui-provider/useGluestackColors.ts`
  - the Gluestack `useToast` hook

---

## 3. Gluestack usage inventory

**Direct `@gluestack-ui` imports** (all 11 files):
- `app/(app)/_layout.tsx`, `OverlayProvider` only;
- `components/ui/{alert-dialog,button,card/index,card/styles,form-control,gluestack-ui-provider/index,gluestack-ui-provider/index.web,input,modal,toast}`.

How app code reaches Gluestack:

| Entry point | Gluestack primitive | Consumers | Products |
|---|---|---|---|
| `components/ui/Button.tsx` | `createButton` (`button/`) | **228** (158 E, 55 G, 6 N, 9 other) | **E, G, N** |
| `components/ui/Input.tsx` | `createInput` and `createFormControl` | **127** (83 E, 37 G, 4 N, 3 other) | **E, G, N** |
| `components/ui/Card.tsx` | `card/` (View plus `tva`) | **46** (37 E, 8 N) | E, N |
| `components/common/Modal.tsx` | `createModal` (`useRNModal`) | **77** (74 E, 3 shared) | E |
| `components/common/Dialog.tsx` | `createAlertDialog` | 9, plus global use through `AppDialogProvider` (54 `appDialog` callers) | E, plus 1 G (`app/(ganesh)/seva/[id].tsx`) |
| `components/common/DateField.tsx` | `createFormControl` | 41 | E |
| `components/search/GlobalSearchModal.tsx` | raw `ui/modal` parts | 1 | E |
| `lib/toast.tsx` | `ui/toast` visuals (Toast, ToastTitle) | 164 callers of `@/lib/toast` (47 G, 6 N) | **E, G, N** |
| `components/ui/gluestack-ui-provider` | `OverlayProvider`, `ToastProvider` | `app/_layout.tsx` (root) | **All** |

**Theme bridge**
- `components/layout/SpendlyUIScope.tsx` applies `vars(toGluestackVars(theme))`, from `theme/gluestackVars.ts`, which maps 28 CSS variables on a View inside the Expense shell.
- `theme/tokens.ts` `gluestackSchemeFor()` pins `dark:` classes to the palette.
- On web, an RN Modal portals outside the scope View, so `Modal` and `Dialog` re-apply `useSpendlyScopeVars()` (SPENDLY-542).
- Outside Expense (Ganesh, Nutrition), Gluestack sees the stock grey variables from `gluestack-ui-provider/config.ts`. The wrappers mostly colour themselves from `useTheme()`, which is why that still looks right.

The full per-component table is in the matrix document.

---

## 4. NativeWind usage inventory

- **Config:**
  - `babel.config.js`: `jsxImportSource: 'nativewind'` and `nativewind/babel`. This is a **global** JSX transform, so every element goes through css-interop.
  - `metro.config.js`: `withNativeWind(config, { input: './globals.css' })`.
  - `nativewind-env.d.ts`.
  - `tailwind.config.js`: `darkMode: process.env.DARK_MODE || 'media'`, `important: 'html'`, content `app/`, `components/`, `utils/`.
  - `globals.css`: three `@tailwind` directives.
- **`className` users (14 files):**
  - `components/ui/{alert-dialog,button,card,form-control,input,modal,toast}/index.tsx`
  - `components/ui/Card.tsx`, `components/ui/Input.tsx`
  - `components/common/{DateField,Dialog,Modal}.tsx`
  - `components/search/GlobalSearchModal.tsx`
  - `app/(dev)/gluestack-sandbox.tsx`
- **Imports of `nativewind`** (`vars`, `useColorScheme`, `cssInterop`): 10 files, all in `components/ui` plus `SpendlyUIScope`.
- **Workarounds that depend on NativeWind:**
  - `lib/pressableStyleFix.ts` (function-style Pressable shim, native only);
  - `patches/react-native-css-interop+0.2.6.patch` (web colour-scheme throw).
- **Implication:** once the Gluestack primitives are replaced, NativeWind has **no product consumers** and can be removed. That removal is a separate, high-blast-radius step: it touches the Babel JSX source, Metro, `pressableStyleFix` and the patch, and it should be its own phase with full-app QA.

---

## 5. Tamagui compatibility findings

| Check | Result | Evidence |
|---|---|---|
| Latest version | `tamagui` **3.3.3** (2026-11-13); v3.0.0 2026-10-10; last 2.x is 2.7.7 | VERIFIED-DOCS https://registry.npmjs.org/tamagui |
| React | Peer `react >=19`, satisfied by 19.2.3 | VERIFIED-DOCS registry |
| React Native | Docs require "React Native 0.81+ with the New Architecture enabled", satisfied by 0.86.2 with New Architecture | VERIFIED-DOCS https://tamagui.dev/docs/intro/installation |
| Expo SDK 57 | The Tamagui repo merged "upgrade Expo 57 and React Native 0.86" | VERIFIED-DOCS https://github.com/tamagui/tamagui/pull/4173 |
| react-native-web | No RNW peer; v3 can target web through RNW or React Strict DOM | VERIFIED-DOCS v3 blog https://tamagui.dev/blog/version-three |
| Compiler optional | "Every feature works at runtime"; the basic setup is `tamagui` plus `@tamagui/config` | VERIFIED-DOCS installation page |
| Metro plugin | `@tamagui/metro-plugin@3.3.3` peer `metro >=0.84.4 <0.88`, satisfied by local 0.84.4 | VERIFIED-DOCS registry |
| Expo guide | `withTamagui(getDefaultConfig(...))` from `@tamagui/cli/metro`, `tamagui.config.ts` using `@tamagui/config/v6`, `TamaguiProvider` in `app/_layout.tsx`, import of `tamagui.generated.css`, `expo start -c` | VERIFIED-DOCS https://tamagui.dev/docs/guides/expo |
| **Package exports** | **BLOCKER.** `tamagui/dist/cjs/theme-update.native.cjs:26` runs `require("@tamagui/core/theme-update")`. `@tamagui/core@3.3.3` has no `react-native` field, `main: dist/cjs`, and `theme-update` only under `exports` (not in `files` as a root shim). `@tamagui/config` is exports-only (no `main`). With `unstable_enablePackageExports=false`, resolution should fail. Tamagui PR #4398 reportedly dropped non-exports support. | VERIFIED-DOCS (unpkg package files, checked directly during this audit); runtime failure INFERRED; PR intent from a secondary summary |
| Reanimated 4 | `@tamagui/animations-reanimated` peer `react-native-reanimated >=3.0.0`; 4.5.1 is in range. No doc states that Reanimated 4 is tested. | VERIFIED range; tested status ASSUMED |
| NativeWind coexistence | No official guidance. NativeWind's global `jsxImportSource` wraps every element, Tamagui components included. Tamagui v3 ships its own Tailwind `className` frontend, which overlaps NativeWind's `className` in concept. | ASSUMED risk; no documented hard failure found |
| Web CSS | `tamagui.generated.css` alongside NativeWind `globals.css` and the Gluestack web provider's injected `<style>` gives three CSS sources | ASSUMED; needs a spike |
| v3 churn | Large breaking release one month ago: Sheet.Frame was split, theme keys became kebab-case, `.styleable()` became `createStyledHOC`, and so on | VERIFIED-DOCS v3 blog |
| Android native build | The basic setup is pure JS. The optional `@tamagui/native-registry` C++ runtime is New Architecture beta; avoid it. | VERIFIED-DOCS (v3 blog) |

**Ways to unblock, all ASSUMED and needing a spike:**
- (a) a custom `resolver.resolveRequest` that resolves `@tamagui/*` subpaths through their `exports` map;
- (b) enabling package exports globally and re-solving the Firebase Auth resolution some other way, which is risky because Firebase Auth persistence regressed before;
- (c) pinning Tamagui 1.x, which still shipped `react-native` redirect maps. This is not recommended because it would start on an abandoned major version.

**Assessment.** Even if it is unblocked, Tamagui would replace a 6-wrapper surface while adding a third styling runtime to an app that is 95% StyleSheet. The value case is weak unless screens are rewritten in Tamagui primitives. That would be an app-wide rewrite touching more than 470 files, which conflicts with "preserve existing architecture and shared UI wrappers" in `CLAUDE.md`. Treat Tamagui as **conditional** (§13, Phase 1 spike with explicit go/no-go criteria).

---

## 6. Iconoir compatibility findings

| Check | Result | Evidence |
|---|---|---|
| Package and version | `iconoir-react-native` **7.12.2** (2026-11-04) | VERIFIED-DOCS https://registry.npmjs.org/iconoir-react-native |
| Peers | `react "18 \|\| 19"`, `react-native ">=0.78.0"`, `react-native-svg "^15.12.0"`, all satisfied (19.2.3 / 0.86.2 / 15.15.4) | VERIFIED-DOCS https://unpkg.com/iconoir-react-native@7.12.2/package.json |
| Expo SDK 57 | No native code; pure react-native-svg components. Nothing is Expo-specific. | INFERRED |
| Entry and Metro (exports off) | `main: dist/index.js` (CJS barrel) and `module: dist/esm/index.mjs`, so the root import resolves. `exports` has `./regular` and `./solid`, which **do not resolve** with exports off. Deep paths `iconoir-react-native/dist/regular/<Name>` and `dist/solid/<Name>Solid` resolve (one file per icon). | VERIFIED-DOCS (package files); resolution INFERRED |
| Bundle size | Root CJS barrel is 116 KB and `require`s every icon. All regular icons total about 2.7 MB unminified. Metro does not tree-shake native bundles, so a root import probably ships all 1,671 icons. **Use per-icon deep imports through a local registry.** | Sizes VERIFIED-DOCS; tree-shaking behaviour ASSUMED |
| Icon set | 1,383 regular plus 288 `…Solid` = 1,671 named exports; PascalCase names | VERIFIED-DOCS (`index.d.ts`). Full list kept at audit time in the session scratchpad. |
| Props | `SvgProps`; defaults `width/height "1.5em"`, `strokeWidth 1.5`, `color "currentColor"`, `fill "none"`, viewBox 24 | VERIFIED-DOCS (`dist/icon.d.ts`, README) |
| `IconoirProvider` | Context with `iconProps` defaults | VERIFIED-DOCS |
| TypeScript | Ships `.d.ts`; `ForwardRefExoticComponent<SvgProps & RefAttributes<Svg>>` | VERIFIED-DOCS |
| Web (RNW) | Renders through react-native-svg on web, the same path Lucide uses today | INFERRED |
| Native gotchas | `"1.5em"` and `currentColor` are web-centric. Always pass numeric `width`/`height` and an explicit `color`, which the `AppIcon` wrapper should enforce. | ASSUMED (needs a device check) |
| Stroke default | Iconoir uses 1.5; the app uses Lucide's 2 (850 elements) plus explicit values of 2.2–2.6 (about 350). This needs a design decision: suggest 1.75 for body icons and 2 for small sizes (≤16) and active nav states. | VERIFIED-LOCAL counts |
| Fill | Only `Star` uses `fill` (favourite in CategoryManager and CategoryPicker); map it to `StarSolid` | VERIFIED-LOCAL |

### 6.1 Proposed icon architecture (`components/icons/`, not created)

```
components/icons/
  AppIcon.tsx          // <AppIcon name="wallet" size="md" tone="muted" active? variant="outline|solid" />
  registry.ts          // semantic key → deep-imported Iconoir component (or custom SVG); the only file importing iconoir
  custom/              // Iconoir-style SVGs for gaps: Rupee, Receipt, ReceiptRupee, Target, PieChart, Ticket, IdCard, Layers, …
  tokens.ts            // ICON_SIZE {xs 12, sm 16, md 20, lg 24, xl 32}, ICON_STROKE {thin 1.5, regular 1.75, bold 2.1}
  iconSet.tsx          // IconSetContext: 'lucide' (default) | 'iconoir'; Expense shell provides 'iconoir'
  types.ts             // AppIconComponent = ComponentType<{size?:number;color?:string;strokeWidth?:number}>
  index.ts
```

- **Semantic keys, not vendor names.** For example `nav.home`, `money.rupee`, `status.warning`. Persisted goal `iconKey` values stay as they are and map through `GOAL_ICONS`.
- **Theme-aware colours.** A `tone` of `default | muted | primary | success | destructive | warning | onPrimary` resolves through `useTheme()`. Raw `color` is still allowed.
- **Active and inactive states** for navigation, following the existing BottomNav/GaneshTabBar pattern: active is accent colour plus bold stroke, inactive is muted plus regular stroke.
- **Adapter type.** About 20 files type props as `LucideIcon` or `ComponentType<{size,color,strokeWidth}>`: SwipeableRow, `lib/toast`, KpiCard, QuickAddWidget, the tab bars and others. `AppIconComponent` keeps that contract, so those props keep working.

**Gaps to resolve before Phase 2:**
- Draw custom SVGs for the 20 "Gap" icons, especially **IndianRupee and Receipt**, which are core finance identity.
- Fix the stroke default.
- Merge the duplicate Lucide names: AlertTriangle/TriangleAlert, Home/House, CheckCircle/CheckCircle2, Pencil/Edit3/SquarePen, Image/ImageIcon, Settings/Settings2, and the chart icons.

---

## 7. Lucide → Iconoir mapping (summary)

The full 219-row table is in [COMPONENT_MIGRATION_MATRIX.md §B](COMPONENT_MIGRATION_MATRIX.md#b-lucide--iconoir-icon-mapping-all-219-icons). Every proposed Iconoir name was checked by script against the published `index.d.ts` export list, and **0 invented names** were found.

| Match quality | Icons | File-references covered |
|---|---|---|
| Exact | 148 | 1,054 |
| Close (same metaphor, slightly different glyph) | 31 | 193 |
| Approx (different metaphor, acceptable) | 20 | 84 |
| **Gap** (no Iconoir equivalent, so a custom SVG or design decision) | 20 | 82 |

The gap icons are: IndianRupee, Receipt, ReceiptText, ReceiptIndianRupee, Target, PieChart, IdCard, Layers, Ticket (G), Inbox (G), HandPlatter (G), CircleStop (G), CircleDot, CornerDownLeft, Delete, FileQuestion, PartyPopper, Baby, PawPrint and UserMinus. Icons marked (G) are Ganesh-only and stay out of scope while Ganesh keeps Lucide.

---

## 8. Expo UI evaluation

**Facts:**
- Installed `@expo/ui` 57.0.9, transitively through expo-router, with no app imports. SDK 57 recommends ~57.0.26 (VERIFIED-DOCS https://docs.expo.dev/versions/v57.0.0/sdk/ui/).
- The package has **no `main`**. The root shims `swift-ui/index.js` and `jetpack-compose/index.js` exist, so those subpaths resolve. There is no root `index.js` or `community/` shim, so the universal `@expo/ui` and `@expo/ui/community/*` should **not** resolve with exports off (INFERRED from the file layout).
- Every Expo UI component must be inside a `<Host>`. Changelog 57.0.4→57.0.9 shows active fixes to BottomSheet, TextField and Menu, so the API is still moving.

| Control | Universal (root, web capable) | Android (Jetpack Compose) | iOS (SwiftUI) | Recommendation |
|---|---|---|---|---|
| Button | Yes, but unresolvable with exports off | Button, IconButton, FAB | Button | **No.** `ui/Button` is themed and shared by 3 products; a native button would diverge visually from web. |
| Switch | Switch (same caveat) | Switch | Toggle | **No** for now. No custom switch inconsistency was found to fix. |
| Date picker | — | DateTimePicker | DatePicker | **Candidate later.** Android-only behind `DateField.android.tsx`, keeping `DatePickerPanel` on web and iOS. Only if users report the custom panel as a problem. |
| Time picker | — | DateTimePicker (time) | DatePicker | Same as date picker |
| Native menus | — | DropdownMenu | Menu, ContextMenu | **No.** `ActionMenuSheet` plus `appDialog.actionMenu` is consistent across web and native. |
| Segmented control | Picker | SegmentedButton | Picker (segmented) | **No.** `ui/SegmentedControl` (13 uses) is themed and works on web. |
| Bottom sheet | BottomSheet (same caveat) | ModalBottomSheet | BottomSheet | **No.** 77 + 45 sheet files depend on `common/Modal` and RN Modal behaviour (keyboard, safe area, centred web dialog). |

**Verdict:** Expo UI does not improve the product without introducing native/web inconsistency. Exclude it from the modernization. Re-check at SDK 58+, when its universal layer matures and if package exports are ever enabled.

---

## 9. Victory Native XL evaluation

### 9.1 Existing charts (VERIFIED-LOCAL, all hand-built)

| Need | Existing component | Built on |
|---|---|---|
| Line or area | `components/charts/SpendingCurveChart.tsx` (5 consumers), `PortfolioCharts` Sparkline | react-native-svg, gradient, scrub tooltip |
| Bar | `components/charts/BarChart.tsx` (8 consumers), `nutrition/SimpleBarChart` | svg plus Reanimated; Views |
| Donut or pie | `components/charts/DonutChart.tsx` (5), `PortfolioCharts` AllocationDonut | svg with hit-testing (`shared/utils/chartHitTest`) |
| Candlestick | `components/portfolio/stockChart/StockChartPlot.tsx` | svg line, candles and volume, inspect tooltip |
| Spending heatmap | `components/dashboard/SpendingHeatmapCard.tsx` | Views plus `withAlpha` |
| Portfolio performance | `StockChartCard`, `PortfolioCharts` | svg |
| Progress ring or stacked bar | `budgets/BudgetParts` ProgressRing, `charts/DistributionBar` | svg; Views |

Ganesh has no charts (it uses ProgressTrack and StatStrip). Nutrition has its own `SimpleBarChart` and `MacroProgressBar`.

### 9.2 Compatibility

| Check | victory-native 42.0.1 | victory-native 43.0.1 (latest) |
|---|---|---|
| Skia peer | `@shopify/react-native-skia >=2.6.0 <3`. **SDK 57 bundles 2.6.2.** | `react-native-skia` (renamed, unscoped) `>=2.15.1 <3`; not the SDK-pinned package |
| Reanimated | `>=3.19.1`, satisfied by 4.5.1 | `>=4.1.7 <5`, satisfied |
| Worklets | — | `>=0.7.0`, satisfied by 0.10.1 |
| Gesture Handler | `>=2.0.0`, satisfied by 2.32 | `>=2 <4`, satisfied |
| React 19 / RN 0.86 | `*` / `*` | `>=19` / `>=0.79` |
| Entry with exports off | `main` and `react-native` fields present, so it resolves | Same |
| Web | 42.0.1 fixed a web Pie bug, so web is a target | Same |

Sources (VERIFIED-DOCS): https://registry.npmjs.org/victory-native, https://raw.githubusercontent.com/FormidableLabs/victory-native-xl/main/lib/CHANGELOG.md, Expo `bundledNativeModules.json` (local expo 57.0.10 and unpkg expo@57.0.33), and https://github.com/FormidableLabs/victory-native-xl/issues/688 for the Skia rename.

### 9.3 Skia implications

- **Android:** adds the Skia native library (prebuilt per ABI). The exact APK delta is **ASSUMED to be several MB per ABI** and must be measured with `npm run perf:verify` and the release report. A development build is required; Expo Go is not, and the app does not use it.
- **Web:** CanvasKit WASM is **"2.9MB when gzipped"**. Run `setup-skia-web` to copy `canvaskit.wasm` to `public/`. Load it with `WithSkiaWeb` or `LoadSkiaWeb` **before** any Skia component renders. With Expo Router in dev, components inside `app/` cannot be loaded that way (VERIFIED-DOCS https://wcandillon.github.io/react-native-skia/docs/getting-started/web/). This conflicts with the Cloudflare/Netlify web budget and the "no pre-fetch" performance standard.
- **Chart types:**
  - Line, Area, StackedArea, Bar, StackedBar, Horizontal* and **Candlestick** are available (CartesianChart).
  - Pie and Donut are available (PolarChart with `innerRadius`).
  - **There is no heatmap.**
  - Pan and zoom are available through `useChartTransformState`.

### 9.4 Recommendation

**Selective adoption only.**
- Pilot one chart where Skia adds real value: the portfolio or stock performance chart with pan, zoom and press tooltips on **native**.
- Keep the SVG fallback on web, unless the pilot shows that the WASM cost is acceptable on a lazily loaded route.
- Keep the SVG charts everywhere else. Restyle them through tokens (`theme.chart.*`), which gets most of the visual gain with no native risk.
- Financial values shown in charts must keep coming from the existing helpers and read model, with no recalculation in the chart layer (`CLAUDE.md` invariant).

---

## 10. Theme architecture analysis

### 10.1 What exists (VERIFIED-LOCAL)

| Layer | Location | Notes |
|---|---|---|
| Tokens | `theme/tokens.ts` (1,191 lines) | `space` (4–32), `radius` (sm 8 … xl 20, sheet 28, full), `typography` (legacy) and MD3 `type` scale, `fontFamily` (Inter 400–700), `elevation` 0–5, `iconSize` (16/20/24/32), `chart` palette, `ColorTokens` (MD3 roles plus success/destructive/warning/info) |
| Provider | `theme/ThemeProvider.tsx` | `AppThemeProvider`, `useTheme`, `ThemeOverride`, `ShellThemeScope`, `useRegisterShellTheme`. Mode is system, light, dark or custom; persisted to AsyncStorage and `users/{uid}` (`theme`, `themeMode`, `accentColor`) |
| Surfaces | `theme/surfaces.ts` | `withAlpha`, `useSurfaces()`: tile, control, track, divider, wash |
| Motion | `theme/motion.ts` | durations, easing, entrance, `useMotionReduced` |
| Gluestack bridge | `theme/gluestackVars.ts`, `components/layout/SpendlyUIScope.tsx` | 28 CSS variables |
| Expense palettes | `theme/tokens.ts` | **Dark:** Midnight Slate (`midnight-emerald` id kept), Forest, Plum, Cocoa. **Light (SPENDLY-677):** **Rose Elegance** (`expense-rose`), Royal Violet, Ocean Blue, Sunset Orange, Lavender Glass, Midnight Sage. Picker `components/settings/ExpensePalettePicker.tsx`; persisted as `expensePalette`; WCAG tests in `theme/expensePalettes.test.ts` |
| Base themes | `light` / `dark` plus 9 accents | Used by Nutrition and as the Ganesh base |
| Ganesh | `theme/ganeshPalette.ts`, `providers/GaneshThemeProvider.tsx`, `components/ganesh/ui/{tokens,surfaces}.tsx` | Fixed festive palette; Ganesh has its own `GANESH_RADIUS`/`GANESH_SPACE` and duplicate `withAlpha`/`useSurfaces` |
| Glass | `components/ui/glassTokens.ts`, `GlassSurface.tsx` | Smoke-glass bottom nav (SPENDLY-561) |
| Responsive | `hooks/useResponsiveLayout.ts` and `shared/utils/responsiveLayout.ts` (Expense: compact <768, medium <1024, expanded ≥1024, desktop dashboard ≥1280); `hooks/useBreakpoint.ts` (Ganesh: <600/<1024); `components/layout/{PageShell,ResponsiveGrid,chrome}`; `WebWidthConstraint` | Recent responsive work (#307, #308) lives here and **must be preserved** |

**Semantic financial colours.** There are **no `income` or `expense` tokens**; screens map money in to `success`, money out or losses to `destructive`, and neutral or info to `info`. Light Expense palettes share `EXPENSE_LIGHT_STATUS`.

### 10.2 Reuse vs modernize

| Keep as is | Modernize (add-only) |
|---|---|
| `AppThemeProvider`, persistence, `ThemeOverride`, `ShellThemeScope` | Add semantic **finance tokens** (`money.in`, `money.out`, `money.neutral`, `money.pending`, `money.promised`) as aliases of existing roles per palette. No colour changes; tests stay WCAG-green. |
| All 10 Expense palettes, including Rose Elegance, and the picker | Add **icon tokens** (size and stroke) next to `iconSize` |
| `space`, `radius`, `type`, `elevation`, `motion` scales | Add **component tokens** (button heights, input heights, card padding, sheet radius) consolidating constants now spread across wrappers |
| `useResponsiveLayout`, `PageShell`, `ResponsiveGrid` | A typography helper (`<AppText variant="titleM">`) over `type`, adopted gradually |
| Ganesh theme stack (out of scope) | Retire `gluestackVars`/`SpendlyUIScope` only after the Gluestack primitives are gone |

If Tamagui is ever adopted, `createTamagui({ tokens, themes })` should be **generated from `theme/tokens.ts`**, one Tamagui theme per existing palette, so the picker and persisted values stay unchanged. Theme names in v3 are kebab-case, which suits the existing ids such as `expense-rose`.

---

## 11. Shared-product dependencies

| Shared surface | Expense | Ganesh | Nutrition | Isolation approach |
|---|---|---|---|---|
| `ui/Button` | 158 | **55** | 6 | Keep the API. Add an internal `design` variant read from an Expense-only `SpendlyDesignScope` context (provided in `app/(app)/_layout.tsx`). Ganesh and Nutrition keep today's rendering by default. |
| `ui/Input` | 83 | **37** | 4 | Same as Button |
| `ui/Card` | 37 | 0 | 8 | Same; Nutrition keeps the default |
| `ui/AddFab` | 2 | 6 | 0 | Same |
| `common/ErrorState`, `SearchBar`, `Skeleton` | 55 / 18 / 25 | 3 / 9 / 9 | 0 | Icons go through `AppIcon`, whose `IconSetContext` defaults to Lucide, so Ganesh is unchanged |
| `common/Dialog` and `AppDialogProvider` | 6 + 54 `appDialog` | 1 | 0 | The root host renders under `ShellThemeScope`; scope the design variant the same way |
| `lib/toast` | many | 47 | 6 | Visual restyle only through scope; API unchanged |
| Root `GluestackUIProvider` | — | — | — | Stays until every product is off Gluestack |
| `theme/ThemeProvider`, `tokens` | 57 | **120** | 14 | Add-only token changes; no renames |
| `components/layout/PageShell`/`PageHeader` | 51 / 42 | 0 / 2 (`chrome`) | 5 / 5 | Shared with Nutrition; scope any visual change |
| Lucide | 322 | 86 | 10 | Only Expense moves to Iconoir; the shared components use `AppIcon` with the context default |
| NativeWind/Babel/Metro | global | global | global | Any change is all-product; isolate it in its own phase |
| Ganesh-only kit | — | `components/ganesh/ui` (94 consumers) | — | **Out of scope**; governed by the Ganesh rules in `CLAUDE.md` |

**Build-time isolation already in place:**
- `EXPO_PUBLIC_PRODUCT` with the Metro `blockList` keeps Expense route code out of the Ganesh and Nutrition bundles.
- **Native dependencies are still autolinked into every product's APK** (`docs/MULTI_APP_SEPARATION_ANALYSIS.md`). Adding Skia or Tamagui's optional native runtime would grow the Ganesh and Nutrition APKs too.

---

## 12. Migration risks (ranked)

| # | Rank | Risk | Mitigation |
|---|---|---|---|
| R1 | **P0** | Tamagui does not resolve with package exports disabled; enabling exports could break Firebase Auth persistence on native | Phase 1 spike in a worktree; no change on `main` until it passes on Android and web for all three product builds |
| R2 | **P1** | Shared wrappers (Button 228, Input 127) change Ganesh and Nutrition visuals | `SpendlyDesignScope` is opt-in from the Expense layout; default rendering stays byte-for-byte the same; visual QA of Ganesh and Nutrition on every primitive change |
| R3 | **P1** | Three concurrent styling systems (StyleSheet, NativeWind, Tamagui) increase bundle size, cognitive load and theme drift | Prefer the token-driven fallback (§13). If Tamagui is adopted, generate its themes from `tokens.ts` and retire NativeWind in a scheduled phase. |
| R4 | **P1** | Iconoir root barrel imports pull every icon into the native bundle | Only `components/icons/registry.ts` imports Iconoir, using deep `dist/regular/*` paths; a lint or test guard forbids root imports |
| R5 | **P1** | 20 icons have no equivalent, including IndianRupee and Receipt | Draw custom SVGs in Iconoir style (24 grid, round caps, 1.5–1.75 stroke) before Phase 2; designer sign-off |
| R6 | P2 | Stroke-weight change (2 → 1.5) makes the UI look lighter and may reduce small-icon legibility on Android | Stroke tokens; check on a small Android phone and at high density |
| R7 | P2 | Skia adds APK size to every product and 2.9 MB of WASM on web | Victory pilot is native-only and lazy; measure with `perf:verify`; go/no-go |
| R8 | P2 | `common/Modal` (77) and 45 direct RN Modal files have inconsistent behaviour; migration may regress keyboard, safe-area or web-centred dialogs (SPENDLY-542/552/753 focus-trap history) | Keep `common/Modal`'s API; migrate RN-Modal files to it one at a time; regression-test the web focus trap |
| R9 | P2 | Removing NativeWind breaks `pressableStyleFix` assumptions and the css-interop patch | Its own phase; remove the shim only after a grep shows no remaining `className`; full-app QA |
| R10 | P2 | Large diffs (435 icon files) conflict with parallel sessions on the same checkout | Worktree per phase; area-by-area PRs; follow the epic branch rules |
| R11 | P3 | Tamagui v3 churn (3.0 a month ago) means further breaking minors are likely | Pin an exact version; upgrade deliberately |
| R12 | P3 | `@expo/ui` subpath availability depends on exports | Not adopted |
| R13 | P3 | Dead components inflate the migration list | Delete them in a cleanup story before Phase 3 (needs approval) |

---

## 13. Recommended target architecture

**Primary recommendation: a token-driven Spendly design system on React Native, with Iconoir and selective Victory.**

```
theme/tokens.ts (+ finance, icon, component tokens; all 10 Expense palettes unchanged)
   │
   ├── components/icons/        AppIcon + Iconoir registry + custom SVGs (Expense scope)
   ├── components/ui/           Same exported APIs (Button, Input, Card, Chip, SegmentedControl, AddFab, GlassSurface)
   │                            internals: Gluestack primitives → in-house RN Pressable/TextInput + Reanimated
   ├── components/common/       Same APIs (Modal, Dialog, DateField, …); Modal/Dialog on RN Modal + Reanimated
   ├── components/layout/       Unchanged (responsive work preserved)
   ├── components/charts/       SVG charts restyled via tokens; Victory XL pilot behind a platform split
   └── forms                    RHF + zodResolver for rewritten forms; validation schemas in shared/
```

- **Why this over Tamagui.**
  - The existing API surface stays the same, as `CLAUDE.md` asks.
  - It needs no Metro or Babel changes.
  - Each step is isolated and can be reverted.
  - No third styling runtime.
  - The premium look comes from tokens, typography, spacing, motion and iconography, none of which needs Tamagui.
- **Tamagui path (conditional).** Run the Phase 1 spike. Go only if all of these hold:
  1. the app resolves with a scoped `resolveRequest` for `@tamagui/*` and package exports stay off;
  2. the Android release build and the web export pass for expense, ganesh and nutrition;
  3. a Tamagui `Button` renders with the Expense palette next to NativeWind without style loss;
  4. bundle growth stays within the `perf:verify` budgets.

  If it goes ahead, Tamagui is used **only inside** `components/ui` and `components/common` wrapper internals. Screens never import `tamagui` directly, which keeps a later rollback to a wrapper revert.

---

## 14. Exact files expected to change (by phase; none changed in Phase 0)

**Phase 1, Tamagui spike (worktree only, discarded unless go):** `package.json`, `package-lock.json`, `metro.config.js`, `babel.config.js` (maybe), new `tamagui.config.ts`, `app/_layout.tsx` (provider), one sandbox route `app/(dev)/tamagui-sandbox.tsx`.

**Phase 2, tokens and icon foundation:**
- New: `components/icons/{AppIcon.tsx,registry.ts,tokens.ts,iconSet.tsx,types.ts,index.ts,custom/*.tsx}` with tests (`components/icons/*.test.ts`: every registry key resolves, and a guard that only the registry imports Iconoir).
- Changed: `theme/tokens.ts` (add-only), `package.json` and lockfile (`iconoir-react-native`), and `app/(app)/_layout.tsx` (provide `IconSetContext='iconoir'` and `SpendlyDesignScope`).

**Phase 3, Expense icon migration (about 340 files, area by area):**
- Navigation: `components/BottomNav.tsx`, `SideDrawer.tsx`, `navigation/DesktopSidebar.tsx`, `MobileActionDock.tsx`, `MonthDrawer.tsx`, `AddActionSheet.tsx`, `components/layout/*`.
- Icon maps: `components/settings/settingsIcons.ts`, `ledger/ledgerSectionIcons.ts`, `fees/feeIcons.ts`, `goals/GoalIcon.tsx` (keys unchanged), `investments/investmentKind.tsx`, `spending/categoryIcons.ts`, `dashboard/{GamificationWidget,NetWorthWidget,NetWorthTotalCard,hero/DashboardHero,KpiCard,QuickAddWidget}.tsx`, `app/(app)/inbox.tsx`, `app/(app)/what-if/index.tsx`, `portfolio/InvestmentCashHistoryModal.tsx`, `transactions/TransactionMoreSheet.tsx`, `onboarding/OnboardingCarousel.tsx`, `settings/SettingsSubmenus.tsx`.
- Shared, product-neutral through the context: `components/common/*` (13 files with Lucide), `components/ui/AddFab.tsx`, `lib/toast.tsx`, `app/welcome.tsx`, `app/(auth)/login.tsx`.
- Remaining Expense directories: `app/(app)/**` (53) and `components/<expense dirs>/**` (269).
- **Not touched:** `components/ganesh/**`, `app/(ganesh*)/**`, `components/nutrition/**`, `app/(nutrition)/**`.

**Phase 4, primitives off Gluestack:** `components/ui/{Button,Input,Card}.tsx`, `components/common/{Modal,Dialog,DateField}.tsx`, `components/search/GlobalSearchModal.tsx`, `lib/toast.tsx`, `app/_layout.tsx` (remove `GluestackUIProvider`), `app/(app)/_layout.tsx` (remove `OverlayProvider`), then delete `components/ui/{alert-dialog,button,card,form-control,input,modal,toast,gluestack-ui-provider}/`, `gluestack-ui.config.json`, `app/(dev)/gluestack-sandbox.tsx`, and remove `@gluestack-ui/*` from `package.json`.

**Phase 5, NativeWind retirement (optional, all products):** `babel.config.js`, `metro.config.js`, `tailwind.config.js`, `globals.css`, `nativewind-env.d.ts`, `lib/pressableStyleFix.ts`, `patches/react-native-css-interop+0.2.6.patch`, `components/layout/SpendlyUIScope.tsx`, `theme/gluestackVars.ts` (and its test), and `theme/tokens.ts` (`gluestackSchemeFor`).

**Phase 6, charts pilot:** `package.json` (`victory-native@42.0.1`, `@shopify/react-native-skia@2.6.2` through `npx expo install`), `components/portfolio/stockChart/StockChartPlot.native.tsx` (new, Victory), and the existing `StockChartPlot.tsx` kept for web.

**Phase 7, forms:** per rewritten form, e.g. `components/ExpenseForm.tsx` and the account/transfer forms, plus schemas in `shared/features/*/schemas`.

---

## 15. Migration phases

| Phase | Goal | Exit criteria | Products touched |
|---|---|---|---|
| 0 | This audit | Docs reviewed by the owner | none |
| 1 | Tamagui spike (time-boxed, worktree) | Go/no-go against the four criteria in §13 | none on `main` |
| 2 | Tokens and icon foundation, custom SVG set, stroke decision | Registry tests green; Expense renders unchanged | Expense layout only |
| 3 | Expense icons → Iconoir, one area per story (navigation, dashboard, money, investments, analytics, planning, settings, common) | No `lucide-react-native` import left under Expense paths, enforced by a guard test with an allowlist for Ganesh and Nutrition | Expense; shared components via context |
| 4 | Gluestack-free primitives (API-preserving) | All wrapper tests green; Ganesh and Nutrition visual QA unchanged; `@gluestack-ui` removed | All, behaviour-neutral |
| 5 | NativeWind retirement (optional) | No `className`; full-app QA | All |
| 6 | Victory XL native pilot | APK and web budgets met; parity of chart values | Expense |
| 7 | RHF + Zod for rewritten forms | Form tests; no change to financial write paths | Expense |
| 8 | Visual polish per screen with the new tokens (premium wealth look) | Owner UI review on local Expo web | Expense |

Each phase gets its own Jira story under a modernization epic, its own branch per `docs/AGENT_WORKFLOW.md`, and approval before merge.

---

## 16. Testing strategy

- **Unit (vitest):**
  - icon registry completeness (every semantic key resolves to a component);
  - the guard "Iconoir is imported only in `components/icons/registry.ts`";
  - the guard "no Lucide under Expense paths", with an allowlist for Ganesh and Nutrition;
  - token tests: WCAG contrast for any new finance tokens, extending `theme/expensePalettes.test.ts`;
  - wrapper prop-contract tests: Button variants map, Modal `isOpen`/`onClose`/`density`.
- **Existing suites must stay green:** `npm test`, `npm run typecheck:shared`, `npx tsc -p tsconfig.json --noEmit`, and the read-model guards listed in `CLAUDE.md`. UI work must not touch them.
- **Build checks per product:** `npm run build:web:expense`, `build:web:ganesh`, `build:web:nutrition`, the Android test APK (`npm run android:test-build`), and `npm run perf:verify` for bundle and APK budgets.
- **Visual QA:** the owner reviews on local Expo web with demo data. Device QA uses Spendly Test on the Firebase emulator, never the production app, restoring the exact `wm size`/density afterwards. Check:
  - small Android phone, tablet, laptop and desktop widths;
  - all 10 Expense palettes, including Rose Elegance;
  - Ganesh and Nutrition **unchanged** after every shared-primitive phase.
- **Interaction regressions:** web modal focus trap (SPENDLY-753), keyboard avoidance in sheets, `pressableStyleFix` function styles, swipe rows, tab swipe.

---

## 17. Rollback strategy

- **Per phase:** one epic branch with one story branch each; merge to `main` only per the workflow. Rollback means reverting the story's merge commit.
- **API-preserving wrappers:** screens never import the new libraries directly; only `components/icons/registry.ts`, the `components/ui` and `components/common` internals, and the chart platform file do. Reverting those files restores the old rendering without touching screens.
- **Context switches:** `IconSetContext` and `SpendlyDesignScope` default to legacy, so removing the Expense-layout provider instantly restores Lucide and the old primitives. That is a one-line rollback.
- **Dependencies:** old and new packages coexist until a phase is signed off: Lucide stays installed until Ganesh and Nutrition decide, and Gluestack stays until Phase 4 exit. Lockfile changes are isolated in their own commits.
- **Charts:** the `.native.tsx` split keeps the SVG implementation; delete the native file to roll back.
- **No data rollback needed:** no Firestore or Supabase schema or field changes. Goal `iconKey` values and category emoji are untouched.

---

## Appendix: Audit findings register (P0–P3)

| ID | Rank | Finding | Location |
|---|---|---|---|
| UI-01 | P0 | Tamagui 3.x requires package exports; repo disables them | `metro.config.js:14`; `tamagui/dist/cjs/theme-update.native.cjs:26` |
| UI-02 | P1 | Button and Input wrappers shared by all three products; any visual change leaks to Ganesh and Nutrition | `components/ui/Button.tsx`, `Input.tsx` |
| UI-03 | P1 | 20 Lucide icons, including IndianRupee and Receipt, have no Iconoir equivalent | §7 |
| UI-04 | P1 | Iconoir root import ships the whole set on native; subpath exports unavailable | `iconoir-react-native` package.json |
| UI-05 | P2 | Overlay fragmentation: 77 `common/Modal` files plus 45 direct RN Modal files plus 54 `appDialog` users plus about 26 `Alert.alert` files (mostly Ganesh) | §3, matrix §A.4 |
| UI-06 | P2 | No central icon wrapper; 1,287 icon elements with hard-coded sizes (only about 47 use `theme.iconSize`) | Lucide inventory |
| UI-07 | P2 | Global NativeWind JSX transform kept alive for 14 files | `babel.config.js` |
| UI-08 | P2 | Skia web cost of 2.9 MB WASM plus a loading gate | §9.3 |
| UI-09 | P3 | Dead UI code: `ui/DashboardSkeleton`, `common/ListItem`, `common/SuccessState`, `AnimatedSuccessCheckmark`, `useGluestackColors`, Gluestack `useToast` | matrix §A |
| UI-10 | P3 | `react-hook-form`, `@hookform/resolvers` and `zustand` declared but unused | `package.json` |
| UI-11 | P3 | Tailwind font families Andika and Outfit referenced but not installed | `tailwind.config.js` |
| UI-12 | P3 | Ganesh duplicates `withAlpha`/`useSurfaces` (by design: its kit is forked) | `components/ganesh/ui/surfaces.tsx` |
| UI-13 | P3 | No `income` or `expense` semantic tokens; meaning is mapped ad hoc onto success and destructive | `theme/tokens.ts` |
