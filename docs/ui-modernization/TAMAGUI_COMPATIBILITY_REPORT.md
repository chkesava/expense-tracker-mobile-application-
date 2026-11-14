# Tamagui Compatibility Report (Phase 1)

| | |
|---|---|
| Date | 2026-11-14 |
| Branch | `experiment/tamagui-compatibility-poc`, in worktree `C:\dev\expense-tamagui-poc`. Cut from `main` @ `64b853a1`. Not merged and not pushed. |
| Main checkout | `C:\dev\expense` stayed on `main` and was left untouched. It keeps its pre-existing changes: `M shared/utils/__snapshots__/financialBaseline.test.ts.snap`, `?? docs/Spendly_Save_Goals_FRD_v1.0(1).md`, and `?? docs/ui-modernization/` (Phase 0). Nothing was reset, stashed or cleaned. |
| Companion | [TAMAGUI_POC_RESULTS.md](TAMAGUI_POC_RESULTS.md), [PHASE_0_ARCHITECTURE_AUDIT.md](PHASE_0_ARCHITECTURE_AUDIT.md) |
| **Decision** | **CONDITIONAL GO.** Use Tamagui **3.3.3 runtime-only** (no compiler), with a **scoped Metro resolver** (Approach B), mounted in the Expense subtree only. The conditions are in §14. |

**Labels used in this report**

| Label | Meaning |
|---|---|
| **VERIFIED** | Reproduced or measured locally. The command or evidence is named. |
| **INFERRED** | Strongly supported by evidence, but not executed. |
| **UNVERIFIED** | Not tested. |
| **BLOCKER** | Prevents safe integration. |

---

## 1. Current architecture (re-verified against the repo)

| Item | Finding | Label |
|---|---|---|
| Expo / RN / React / RNW | expo 57.0.10, react-native 0.86.2, react 19.2.3, react-native-web 0.21.2, expo-router 57.0.10, metro 0.84.4, reanimated 4.5.1, worklets 0.10.1 (`node_modules/*/package.json`) | VERIFIED |
| New Architecture | `android/gradle.properties` has `newArchEnabled=true` and `hermesEnabled=true` | VERIFIED |
| Metro | `unstable_enablePackageExports = false` (`metro.config.js:14`). Other customizations: per-product `blockList`; a `product-splash-overlay` alias; an `expo-quick-actions` resolve shim (SPENDLY-96); `withNativeWind`. No Tamagui config existed. | VERIFIED |
| Babel | `babel-preset-expo` with `jsxImportSource: 'nativewind'`, `nativewind/babel` and the reanimated plugin | VERIFIED |
| Firebase, native | `lib/firebase.native.ts`, `lib/auth.native.ts` and `lib/firestore.native.ts` use **`@react-native-firebase/*`** (SPENDLY-638). The session lives in the native keystore. No JS-SDK Auth is created on native. | VERIFIED (code). Also, the baseline Android bundle contains **0 `@firebase/*` modules** (module-graph scan). |
| Firebase, web | `lib/firebase.ts` with `lib/createAuth.web.ts` uses the Firebase JS SDK `getAuth` with browser persistence. The bundle resolves to `@firebase/auth/dist/esm/index.js`. | VERIFIED |
| UI | Gluestack wrappers, `useTheme()`, the 10 Expense palettes, NativeWind and the shared components are as described in the Phase 0 audit. Re-checked: `components/ui/*` and `theme/tokens.ts` match. | VERIFIED |

**Finding F-1.** The `metro.config.js` comment justifies `unstable_enablePackageExports = false` with *"Firebase Auth RN entry (getReactNativePersistence / AsyncStorage)"*. **That reason is obsolete.** Native Auth no longer uses the JS SDK. With exports turned on globally, the Firebase module set is byte-for-byte identical on Android and web (§6). (VERIFIED)

Exports must still stay off globally, for a different reason (§3A).

---

## 2. Exact root cause

| | |
|---|---|
| Failing module | `@tamagui/core/theme-update` |
| Requested from | `tamagui/dist/cjs/theme-update.native.js` (Android) and `tamagui/dist/esm/theme-update.mjs` (web) |
| Error (VERIFIED, `expo export`, both platforms) | `Unable to resolve module @tamagui/core/theme-update … could not be found within the project` |
| Export mapping | `@tamagui/core@3.3.3` has `main: dist/cjs`, no `react-native` field, and `exports["./theme-update"]`. There is no `theme-update` file or folder at the package root. |
| Cause | With `unstable_enablePackageExports = false`, Metro resolves `pkg/sub` as a file path only, so `exports`-only subpaths cannot resolve. (VERIFIED: the same import resolves once exports are enabled for it, see §3.) |

**Scope of the problem is wider than one file (VERIFIED, `scripts/subpaths.cjs`).** Tamagui 3.3.3 runtime packages import **about 20 exports-only subpaths**:
- `@tamagui/core/{theme-update,dom}`
- `@tamagui/web/{dom,theme-update,static-resolve}`
- `@tamagui/animation-helpers/*`
- `@tamagui/style-grammar/{runtime,transitions,token-categories,v6-themes}`
- `@tamagui/themes/{v5,v5-subtle,builder}`
- `@tamagui/animations-css/extras`
- two non-Tamagui targets: `@expo/ui/community/menu` and `react-native/Libraries/Renderer/shims/ReactNative`

So patching a single file cannot fix it.

**Does it affect other existing dependencies?**
- With exports **off**, the current app builds. Nothing else is broken today.
- The problem is specific to packages that are exports-only. **Tamagui 3.x is one; Tamagui 2.x is not** (0 such subpaths). (VERIFIED)

---

## 3. Approaches tested

### A. Standard (official) integration
Global `unstable_enablePackageExports = true`, plus `withTamagui()` from `@tamagui/cli/metro` with the optimizing compiler.

| Check | Result | Label |
|---|---|---|
| Builds (Android and web `expo export`) | Yes (`official-expense-*`) | VERIFIED |
| Firebase modules | Unchanged (0 diff lines, Android and web) | VERIFIED |
| **Blast radius of global exports** | **19 existing packages re-resolve to different files.** Android: 177 modules removed and 185 added outside Tamagui. Web: 79 removed and 84 added. Affected: `zod`, `@tanstack/query-core` / `react-query` (src → build/modern), `@noble/hashes` (→ esm), `@react-aria/*`, `@gluestack-ui/utils`, `@babel/runtime` helpers, `tailwind-merge`, `tailwind-variants`, `clsx`, `@radix-ui/*`, `expo-quick-actions`, `expo-status-bar`, `react-native-web` internals, and others. `@expo/ui/jetpack-compose` dropped out of the Android graph. | VERIFIED (module-graph diff) |
| New warning | `Attempted to import "@noble/hashes/crypto.js" which is not listed in the "exports"… Falling back`, on Android and web | VERIFIED |
| Compiler cost | Android export **738 s** vs about 170 s; Hermes bundle **17.3 MB** vs 12.8 MB (+35%). Web export 532 s. | VERIFIED |
| Dependency drift | `@tamagui/cli` brings `@tamagui/static` and `@tamagui/vite-plugin`, which **hard-depend on `react-native-web ~0.21.4`** and forced RNW 0.21.2 → 0.21.4. It also adds about 157 dev packages (express, ts-morph, esbuild-register, …). | VERIFIED (`npm ls`, lockfile diff) |
| Compiler and NativeWind transformer chain | `withTamagui` replaces `babelTransformerPath` and wraps NativeWind's. It built, but it is a fragile chain. | VERIFIED (build) / INFERRED (fragility) |
| Expo Router | Works (same route tree) | VERIFIED (build) |

**Verdict: NOT recommended.** It is not a BLOCKER, but its regression surface is unacceptable: it re-resolves 19 production dependencies, including money-adjacent ones (zod schemas, react-query market data, noble hashes). It also brings large build-time and bundle costs and forces an RNW bump.

### B. Scoped Metro resolver (recommended)
Package exports are turned on **only** for requests whose specifier is `tamagui` or `@tamagui/*`. Everything else keeps the legacy resolution.

```js
// metro.config.js, inside the existing resolveRequest
const TAMAGUI_SPECIFIER = /^(tamagui|@tamagui\/[^/]+)(\/|$)/;
if (TAMAGUI_SPECIFIER.test(moduleName)) {
  return context.resolveRequest({ ...context, unstable_enablePackageExports: true }, moduleName, platform);
}
```

| Check | Result | Label |
|---|---|---|
| Builds: Expense, Ganesh and Nutrition × Android and web (6 exports) | All exit 0 | VERIFIED |
| Existing modules changed (Expense Android and web) | **0 removed.** The only additions are Tamagui (504/519 modules), `@floating-ui/*` and `@react-native/normalize-color`. | VERIFIED |
| Firebase modules | 0 diff, Android and web | VERIFIED |
| Ganesh and Nutrition module graphs | **Identical to baseline**, with 0 Tamagui modules, on both platforms | VERIFIED |
| Origin-based widening (`TAMAGUI_POC_SCOPE=origin`) | Not needed. The two non-Tamagui exports-only targets (`@expo/ui/community/menu`, the RN renderer shim) are not reached by the runtime graph we use. The switch is kept, off by default. | VERIFIED (build passes without it) |
| Maintainability | About 15 lines; no hard-coded paths; it composes with the existing shims and NativeWind | — |

Note that a Tamagui package resolving one of *its own* non-Tamagui dependencies (e.g. `@floating-ui/react-dom`) still uses legacy resolution. That works today; if a future Tamagui release adds an exports-only third-party dependency, the build fails loudly. That is safe, not silent.

### C. Targeted package adaptation

| Option | Result | Label |
|---|---|---|
| Patch the root shims (`patch-package`) | Rejected. It needs about 20 shim files across about 10 packages and would have to be redone on every Tamagui release (39 stable 3.x releases in 5 weeks). | INFERRED (from the subpath scan) |
| **Tamagui 2.7.7** (last 2.x) | **Builds with Metro completely unchanged** on Android (167 s) and web (191 s). Firebase modules are identical. It has 0 exports-only subpaths, because it ships root shim folders (`v4/`, `v5/`, …). | VERIFIED |
| Status of 2.x | **Frozen**: the last release was 2026-08-15. v3 has many breaking changes (theme keys, Sheet parts, Select `index` removed, token grammar), so adopting 2.x now means a forced rewrite later, and that later upgrade would need Approach B anyway. | VERIFIED (npm `time`) |

**Verdict:** 2.7.7 is a valid fallback if a zero-Metro-change policy is mandatory. It is not recommended, because it starts on an abandoned major version.

---

## 4. Dependencies and versions

**Final POC state (`package.json`):**
- `tamagui` **3.3.3**
- `@tamagui/config` **3.3.3**

Both are exact pins; nothing else was added. Install-time effects:

| Check | Result |
|---|---|
| Packages added | 121 runtime packages, all pure JS. **None** has `android/`, `ios/`, a podspec or an Expo module config, so there is no native build change for any product. (VERIFIED) |
| Existing versions changed | **0** (lockfile diff vs `HEAD`). `react-native-web` stays 0.21.2. |
| Transitive additions | `@floating-ui/*`, `@react-native/normalize-color`, `motion`/`framer-motion` (installed; not in the bundle graph) |
| Peer dependencies | `tamagui`: `react >=19`, optional `react-native-safe-area-context *`. `@tamagui/animations-reanimated`: `react-native-reanimated >=3.0.0`; 4.5.1 is installed and used. |

**Versions tested but not kept:**
- `@tamagui/cli` 3.3.3 (Approach A)
- `tamagui` / `@tamagui/config` 2.7.7 (Approach C)

**Versions not used:**
- beta (`3.0.0-beta.*`), canary and prepub tags
- the optional C++ `@tamagui/native-registry` (New Architecture beta)

---

## 5. Metro configuration changes (POC branch)

1. **`TAMAGUI_POC_RESOLVER` experiment switch.**
   - Values: `off`, `global`, `scoped` (default) and `official`.
   - It exists only to reproduce §3. A production change keeps **only** the scoped branch, without the env switch.
2. **Expense-only sandbox.** When `EXPO_PUBLIC_PRODUCT` is set and is not `expense`, `app/(dev)/tamagui-sandbox.tsx` is added to `blockList`. Without this, Expo Router bundles every `(dev)` route into every product.

`babel.config.js` is unchanged; there is no Tamagui Babel plugin and no compiler.

---

## 6. Firebase regression results

**Method (web).**
- Firebase Local Emulator Suite, project `demo-spendly`. `.env.local` points the build at the emulator; **no production calls**.
- Playwright drove `scripts/firebase-regression.cjs` against the dev server.
- Emulator data was reset and reseeded before each run.
- The baseline is the unmodified `main` checkout, served on port 8082.

| Test | Baseline (`main`) | POC (final deps, scoped) |
|---|---|---|
| Startup reaches the login screen | PASS | PASS |
| Login (email and password) | PASS | PASS |
| Firestore read (seeded "HDFC Savings" renders on `/ledger`) | PASS | PASS |
| Firestore **write** (app's first sign-in creates categories through its normal write path) | PASS (0 → 150 docs) | PASS (0 → 150 docs) |
| Auth persists across a browser restart (same profile) | PASS | PASS |
| Restored session reads Firestore (token valid) | PASS | PASS |
| Logout returns to login | PASS | PASS |
| Signed-out state persists across restart | PASS | PASS |
| Console errors | 0 | 0 |

Additional runs:
- The baseline-equivalent sequence was run twice on the POC: 8/8 each time, 0 errors.
- One intermediate POC run (interim dependencies) logged a single `FirebaseError: Firestore shutting down` from `authProvider.ensuringCategoryHierarchyLogin`, when logout landed while the post-restart category check was running. It did not recur in four later runs. **INFERRED** to be an existing logout and write race exposed by timing, not caused by Tamagui: the sandbox contains no Firebase code, and the Firebase module graph is identical.

**Module-level evidence.**
- Firebase resolution is identical in all approaches (A, B, C) on Android and web.
- The **Android bundle contains no Firebase JS SDK modules**, so Metro package-exports settings cannot affect native Auth persistence.

**Not tested:**
- Native Auth persistence on a device; there is no device (§7). By the module-graph evidence it is unaffected (INFERRED).
- Forced token refresh. Only "restored session can read" was checked.

**Not touched:** production data, Firebase rules, schemas and write paths.

---

## 7. Android results

| Test | Result | Label |
|---|---|---|
| Release-mode JS bundle (`expo export --platform android`, Hermes): Expense, Ganesh, Nutrition | Builds; module graphs as in §3B | VERIFIED |
| Native build impact | None: there are no native packages. The APK changes only through the JS bundle. | VERIFIED (package scan) / INFERRED (APK) |
| **Development build, app startup, component rendering, Dialog/Sheet, keyboard, navigation, native Firebase Auth on a device** | **Not run.** `adb devices` lists none, and the Android SDK has no emulator installed (`%LOCALAPPDATA%\Android\Sdk\emulator` is absent). | **UNVERIFIED** |
| Reanimated 4 animation driver at runtime | Used on web (through reanimated-web): Sheet and Dialog animate. Native is not run. | VERIFIED (web) / UNVERIFIED (native) |

---

## 8. Web results

| Test | Result | Label |
|---|---|---|
| Dev server (`expo start --web`) | Runs; sandbox renders | VERIFIED |
| Production export | Builds (Expense, Ganesh, Nutrition) | VERIFIED |
| All 12 palettes render (10 Expense plus light/dark) | Yes (screenshots) | VERIFIED |
| Dialog opens, closes on Escape, focus returns to the page | Yes | VERIFIED |
| Sheet opens and closes | Yes, but **it portals full-viewport (1280 px) outside the app's 480 px web column**, and the handle renders behind the sheet | VERIFIED (limitation) |
| Responsive (390 px phone width) | Layout reflows; `Select` adapts to a Sheet but **shows the raw value (`hdfc`) instead of the label** until opened | VERIFIED (limitation) |
| Existing Expense screen unaffected | `/ledger` Money screen **0.000% pixel difference** vs baseline (jimp diff) | VERIFIED |
| Browser console errors | 0 | VERIFIED |
| Theming pitfall found and fixed | Plain theme names (`midnight-emerald`) get **no CSS on web**. Palettes must be sub-themes of a scheme (`dark_midnight-emerald`). | VERIFIED |
| Styling pitfall found | v6 config `styleCompat: "web"`: a unitless `lineHeight: 34` rendered as **952 px** (34 × font size). Ported StyleSheet values change meaning. | VERIFIED |

---

## 9. Bundle size and performance

All builds are production `expo export` with source maps. The baseline is the same commit without Tamagui. "POC" means the final dependencies plus the full sandbox.

| Target | Baseline | POC | Δ |
|---|---|---|---|
| Expense Android (Hermes `.hbc`) | 12,839,920 B | 14,051,348 B | **+1.21 MB (+9.4%)** |
| Expense web JS (raw) | 10,883,501 B | 11,941,506 B | **+1.06 MB (+9.7%)** |
| Expense web JS (gzip -9) | 2,422,749 B | 2,690,356 B | **+268 KB (+11.0%)** |
| Ganesh Android / web | 8,884,480 / 7,675,487 | 8,915,436 / 7,675,487 | +31 KB / 0. Same module graph; the Android delta is INFERRED build-path noise, because the baseline was built from a different checkout path. |
| Nutrition Android / web | 7,131,748 / 6,492,551 | 7,131,704 / 6,492,578 | −44 B / +27 B (noise) |
| Expense Android, Approach A (compiler) | — | 17,308,309 B | +4.47 MB (+35%) |
| Web cold start to first screen (prod build, local, unthrottled, 7 runs) | median **1774 ms** | median **1855 ms** | **+81 ms (+4.6%)** |
| JS heap at first screen | ~38 MB | ~40 MB | +2 MB |

**Notes:**
- Tamagui is in the main Expense bundle only because the sandbox route is. Real adoption costs about the same fixed amount for the library, plus whatever components are used.
- The **APK/AAB** was not built. With no native code added, APK growth is about the Hermes bundle delta (INFERRED).
- No claim of faster rendering is made; render performance was not benchmarked beyond the startup figure.
- `npm run perf:verify` was not run.

---

## 10. Known limitations

1. Android and iOS runtime behaviour is **unverified**: no device or emulator was available, and there is no macOS.
2. Web Sheet and Popover portals escape the 480 px `WebWidthConstraint` column. This is the same class of issue as SPENDLY-542/752. Production needs `Adapt` (Dialog on wide screens) or a constrained portal host.
3. `Select` inside `Adapt` shows the raw value until opened. Pass a display value explicitly.
4. `styleCompat: "web"` lineHeight semantics differ from RN StyleSheet (a multiplier, not pixels).
5. v3 themes must follow the `<scheme>_<name>` hierarchy; the adapter handles this.
6. Tamagui's tokens (Tailwind-style numeric `space` and `size`) coexist with Spendly's named tokens (`xs`…`xxl`). Two vocabularies need a lint or convention.
7. No icons in the sandbox. Iconoir is not installed yet (Phase 2 of the audit); text glyphs are used.
8. The `TamaguiProvider` is scoped to the sandbox. Mounting it in `app/(app)/_layout.tsx` was **not** done or tested.
9. Gluestack, NativeWind and Tamagui would coexist: three styling runtimes. NativeWind's JSX transform wraps Tamagui elements too; no conflict was observed.

---

## 11. Maintenance risks

| Risk | Rank | Mitigation |
|---|---|---|
| v3 release churn: 39 stable releases in 5 weeks, with breaking API changes seen (e.g. `Select.Item index` removed) | P1 | Pin exact versions; upgrade deliberately, with the sandbox and the module-graph diff as a gate |
| Scoped resolver depends on Metro's `context.resolveRequest` / `unstable_enablePackageExports` (an "unstable_" API) | P2 | A unit test for the resolver predicate, plus a CI module-graph diff for non-Tamagui packages; re-check on every Expo SDK upgrade |
| A future Tamagui release adds an exports-only **third-party** dependency | P2 | It fails loudly at build. The widen-by-origin switch (`TAMAGUI_POC_SCOPE=origin`) is already designed. |
| Three styling systems during migration | P1 | Tamagui is used only inside `components/ui/tamagui/*` and wrapper internals; screens never import `tamagui` directly |
| The compiler (Approach A) later becomes "required" for performance | P2 | Re-evaluate after Expo turns package exports on by default for this app, i.e. if the Firebase reason stays obsolete and the 19 re-resolved packages pass their own regression |
| Stale `metro.config.js` comment misleads future agents (F-1) | P3 | Update the comment in the production story |

---

## 12. Recommended integration architecture

```
metro.config.js        scoped resolver for tamagui/@tamagui/* (exports stay OFF globally)
components/ui/tamagui/ config.ts   createTamagui: v6 base + Spendly tokens + palette themes + Inter + reanimated driver
                       theme.ts    Spendly palettes → <scheme>_<palette> sub-themes (read-only from theme/tokens.ts)
                       tokens.ts   v6 numeric scales + Spendly named space/radius
                       provider.tsx SpendlyTamaguiProvider (follows useTheme(); scheme + palette sub-theme)
app/(app)/_layout.tsx  (future) <SpendlyTamaguiProvider> inside ThemeOverride/SpendlyUIScope; Expense only
components/ui/*        wrappers keep their APIs; internals may move to Tamagui one at a time
```

**Rules:**
- No change to `app/_layout.tsx`, `GluestackUIProvider` or `ThemeProvider`.
- No compiler.
- Ganesh and Nutrition never mount the provider.
- Screens do not import `tamagui` directly.

---

## 13. Future upgrades

If Expo/Firebase usage lets the app enable package exports globally, the scoped resolver becomes unnecessary. F-1 shows the Firebase reason is already gone; the remaining gate is regression-testing the 19 re-resolved packages (§3A). That could be its own story. No Expo/RN upgrade is needed for Tamagui itself: its stated requirements (React 19, RN 0.81+ with the New Architecture) are already met.

---

## 14. GO / CONDITIONAL GO / NO-GO

### Decision: **CONDITIONAL GO**

**Evidence:**
- Tamagui 3.3.3 integrates with **no Firebase change**: identical module graph, and 8/8 Auth/Firestore regression tests pass, matching the baseline.
- **No change to existing Expense, Ganesh or Nutrition modules or screens**: 0 modules removed, Ganesh and Nutrition graphs identical, Money screen 0.000% pixel diff.
- **No native code.**
- All 10 Spendly palettes, rendered from the real tokens.
- A clean typecheck (0 errors).
- Full unit suite 9249/9249. The first of three runs, made under heavy parallel build load, had 2 failures in 1 file that did not reproduce in the next two runs; their names were not captured.

**Conditions before production adoption:**
1. **Android device validation** of a dev or test build (`npm run android:test-build` against the emulator):
   - startup;
   - sandbox rendering;
   - Sheet gestures and keyboard;
   - Reanimated driver;
   - native Auth persistence across a force-stop.
2. **iOS** validation if iOS is in scope.
3. Keep **only** the scoped resolver (drop the experiment switch). Add a resolver unit test and a CI module-graph guard showing that non-Tamagui resolution is unchanged.
4. Solve web overlay containment (Sheet/Popover vs the 480 px column) before migrating any overlay.
5. Accept the **Expense bundle cost**, about +1.2 MB Hermes and about +268 KB gzip on web, through `perf:verify` budgets.
6. Pin exact Tamagui versions, with an upgrade gate (sandbox plus module diff).
7. Do **not** adopt the compiler (Approach A).

**If NO-GO were required instead**, the fallback is Tamagui 2.7.7 (zero Metro change, verified to build). It is not recommended, because 2.x is frozen.
