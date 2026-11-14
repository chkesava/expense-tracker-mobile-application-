# Tamagui POC — Results and Reproduction

The decision and its evidence are in [TAMAGUI_COMPATIBILITY_REPORT.md](TAMAGUI_COMPATIBILITY_REPORT.md).

- **Branch:** `experiment/tamagui-compatibility-poc`
- **Worktree:** `C:\dev\expense-tamagui-poc`
- **Status:** Experiment only. Do not merge.

## What the POC contains

| File | Purpose |
|---|---|
| `components/ui/tamagui/tokens.ts` | Tamagui v6 base scales plus Spendly `space`/`radius`, read from `theme/tokens.ts` |
| `components/ui/tamagui/theme.ts` | Spendly palette → Tamagui theme adapter (12 themes, `<scheme>_<palette>`) |
| `components/ui/tamagui/config.ts` | `createTamagui`: v6 base, Spendly tokens and themes, Inter faces, Reanimated driver, longhands allowed, no `<html>` theme class |
| `components/ui/tamagui/provider.tsx` | `SpendlyTamaguiProvider`. Follows `useTheme()` or a forced palette. Scoped; not mounted at the root. |
| `components/ui/tamagui/index.ts` | Barrel. Screens import Tamagui setup from here. |
| `app/(dev)/tamagui-sandbox.tsx` | Dev-only sandbox (no navigation entry; static sample data; no Firebase) |
| `lib/tamaguiTheme.test.ts` | 6 tests: all palettes registered, scheme nesting, colours copied verbatim, matching key sets, ramp, `mix` |
| `metro.config.js` | Experiment resolver switch (`TAMAGUI_POC_RESOLVER`), plus the sandbox blocked outside Expense |
| `package.json` / lockfile | `tamagui@3.3.3` and `@tamagui/config@3.3.3`, exact pins |
| `docs/ui-modernization/tamagui-poc/` | Screenshots, regression JSON and the scripts used |

The sandbox covers:
- **Basic components:** Button, Text (`SizableText`, `Paragraph`, `H3`), Input, TextArea, Checkbox, Switch, RadioGroup, Select (adapts to a Sheet at `max-md`), Spinner.
- **Layout:** Card-style surfaces, `XStack`/`YStack`, Separator.
- **Interactive:** Dialog, Sheet, Popover, Tabs, Tooltip.
- **Spendly examples:** account balance card, monthly spend with budget bar, income vs expense, transaction list rows, statistics, primary and secondary actions.
- **Palette switcher:** all 12 themes. It is local state only and never writes the saved theme.

## Screenshots (web, Playwright, final dependencies)

| | |
|---|---|
| Midnight Slate (default Expense) | ![](tamagui-poc/sandbox-midnight-slate.png) |
| Rose Elegance | ![](tamagui-poc/sandbox-rose-elegance.png) |
| Ocean Blue | ![](tamagui-poc/sandbox-ocean-blue.png) |
| Midnight Forest | ![](tamagui-poc/sandbox-midnight-forest.png) |
| Base light | ![](tamagui-poc/sandbox-light.png) |
| Dialog | ![](tamagui-poc/sandbox-dialog.png) |
| Sheet (shows the full-viewport portal limitation) | ![](tamagui-poc/sandbox-sheet.png) |
| Phone width, 390 px (shows the Select raw-value limitation) | ![](tamagui-poc/sandbox-phone.png) |
| Existing Money screen: baseline | ![](tamagui-poc/expense-money-baseline.png) |
| Existing Money screen: POC (0.000% pixel diff) | ![](tamagui-poc/expense-money-poc.png) |

No Android or iOS screenshots exist: no device or emulator was available.

## Reproduce

All commands run from `C:\dev\expense-tamagui-poc`. Use the local emulator only; `.env.local` must set `EXPO_PUBLIC_FIREBASE_EMULATOR_HOST`.

```sh
npm ci

# 1. Emulator with demo data (project demo-spendly; never production)
npm run emulators:local          # keep running
npm run emulators:seed

# 2. Web dev server, Expense, scoped resolver (default)
EXPO_PUBLIC_PRODUCT=expense npx expo start --web --port 8081 --clear
# open http://localhost:8081/tamagui-sandbox

# 3. Firebase regression + sandbox checks + screenshots
node docs/ui-modernization/tamagui-poc/scripts/firebase-regression.cjs http://localhost:8081 poc --sandbox

# 4. Root-cause reproduction (expect "Unable to resolve module @tamagui/core/theme-update")
TAMAGUI_POC_RESOLVER=off EXPO_PUBLIC_PRODUCT=expense npx expo export --platform android --clear --output-dir /tmp/off

# 5. Module-graph comparison (any two exports made with --source-maps)
node docs/ui-modernization/tamagui-poc/scripts/modlist.cjs <exportDir> <out.txt>

# 6. Exports-only subpath scan
node docs/ui-modernization/tamagui-poc/scripts/subpaths.cjs .

# 7. Web cold-start comparison of two production exports
node docs/ui-modernization/tamagui-poc/scripts/startup.cjs <baselineWebDir> <pocWebDir> 7
```

The scripts reference the worktree path `C:/dev/expense-tamagui-poc` for Playwright. Set `PW_ROOT` to point the regression script elsewhere.

**Resolver modes:**

| `TAMAGUI_POC_RESOLVER` | Approach | Effect |
|---|---|---|
| `scoped` (default) | B | Exports are on for `tamagui`/`@tamagui/*` only |
| `off` | — | Original behaviour, so Tamagui fails to resolve |
| `global` | A without the compiler | Exports on for all packages |
| `official` | A | Global exports plus `withTamagui`. Needs `npm i -D @tamagui/cli@3.3.3`, which bumps RNW to 0.21.4. |

## Checks run (final state)

| Check | Result |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | 0 errors |
| `npx vitest run lib/tamaguiTheme.test.ts theme/` | 403/403 |
| `npm test` | 667/667 files, 9249/9249 tests on two consecutive runs. The first run, made under parallel Metro load, failed 2 tests in 1 file (names not captured; not reproduced). |
| Firebase regression (web, emulator) | POC 13/13; baseline 8/8 (same 8 Firebase checks); 0 console errors |
| `expo export` Android and web × Expense, Ganesh, Nutrition | All pass; Ganesh and Nutrition graphs identical to baseline |
| Not run | Android/iOS device runtime, APK/AAB build, `npm run perf:verify`, `npm run test:rules` (no rules changed) |
