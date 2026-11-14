# Spendly Expense Design System on Tamagui (Phase 2) — first draft

| | |
|---|---|
| Date | 2026-11-15 |
| Status | **First draft (Stage A).** Filled in incrementally as Stages B–H land; this is not a finished spec. |
| Scope | **Expense only.** Ganesh Seva and Nutrition Tracker never consume this system. |
| Companions | [TAMAGUI_FULL_COMPONENT_CATALOG.md](TAMAGUI_FULL_COMPONENT_CATALOG.md), [TAMAGUI_COMPONENT_MIGRATION_PLAN.md](TAMAGUI_COMPONENT_MIGRATION_PLAN.md), [ICONOIR_MIGRATION_MATRIX.md](ICONOIR_MIGRATION_MATRIX.md), [TAMAGUI_COMPATIBILITY_REPORT.md](TAMAGUI_COMPATIBILITY_REPORT.md) (Phase 1 evidence) |

## 1. Principles

1. **Tokens have one source of truth: `theme/tokens.ts`.** Tamagui never defines a colour, space, radius or typography value of its own — `components/ui/tamagui/{tokens,theme,typography}.ts` only adapt what already exists. Changing a palette in `theme/tokens.ts` changes the Tamagui tree automatically; there is no second place to edit.
2. **Public APIs don't change.** Every migrated component (`ui/Button`, `common/Modal`, the toast facade, …) keeps its existing props. A screen that already uses `<Button variant="primary">` does not change when Button's internals move to Tamagui.
3. **Expense only, enforced structurally, not by convention.** `SpendlyDesignScope` defaults to `"legacy"`; only `app/(app)/_layout.tsx` sets it to `"tamagui"`. Ganesh and Nutrition never import anything under `components/ui/tamagui/` or `components/icons/` with Iconoir active — they get the default at every layer, with no per-screen opt-out to remember.
4. **No compiler, no global exports change.** The scoped Metro resolver (`scripts/metro/tamaguiResolver.js`) is the only Metro change, verified in Phase 1/Story 0 to leave Ganesh and Nutrition's bundles byte-identical.
5. **Premium means restraint, not decoration.** Modern enterprise minimalism: clean type hierarchy, consistent spacing, subtle borders/shadows, calm cards. No feature is added to the catalog "because Tamagui has it" — see the SKIP rows in the full catalog.
6. **Every adoption decision is traceable to installed-package evidence**, not marketing copy or memory. The catalog, migration plan and icon matrix were each built from `node_modules` and re-verified, with a stated verification method.

## 2. Token layer (`components/ui/tamagui/`)

| File | Role | Status |
|---|---|---|
| `tokens.ts` | Tamagui v6 base scales (`$1`…`$10` sizing) plus Spendly's named `space`/`radius` steps added alongside | Carried over from Phase 1, verified in Story 0 |
| `theme.ts` | Converts each of the 10 Expense palettes (+ base light/dark) into a Tamagui `<scheme>_<palette>` sub-theme, built from `createTheme()` — the exact function `useTheme()` uses | Carried over from Phase 1; type bug fixed in Story 0 (ramp/shadow keys were silently dropped from the inferred type) |
| `typography.ts` | **Not yet written (Stage B).** Will map Spendly's `type` scale (titleL/M/S, bodyL/M/S, labelL/M/S, all Inter-based) onto Tamagui's `createFont` face/size tables, so `H1`–`H6`/`SizableText`/`Paragraph` read Spendly's actual type scale instead of Tamagui's defaults |
| `config.ts` | `createTamagui()`: v6 base + Spendly tokens/themes + Inter fonts + the Reanimated animation driver; `onlyAllowShorthands: false` so longhand props (`padding`, `backgroundColor`) stay legal; `addThemeClassName: false` so Tamagui never fights Gluestack/NativeWind for `<html>`'s theme class | Carried over from Phase 1 |
| `provider.tsx` | `SpendlyTamaguiProvider` — follows the active `useTheme()` palette by default, or an explicit override (used by the dev sandbox's palette switcher) | Carried over from Phase 1 |

## 3. Scoping mechanism

**Not yet built — a Stage B deliverable.** Planned shape, consistent with the Phase 0 audit's recommendation:

```tsx
// components/ui/designScope.tsx (Stage B)
type DesignScope = "legacy" | "tamagui";
const SpendlyDesignScopeContext = createContext<DesignScope>("legacy");
export const useSpendlyDesignScope = () => useContext(SpendlyDesignScopeContext);
export function SpendlyDesignScope({ scope, children }: { scope: DesignScope; children: ReactNode }) { ... }
```

`app/(app)/_layout.tsx` wraps the Expense shell in `<SpendlyDesignScope scope="tamagui">` alongside the already-planned `<SpendlyTamaguiProvider>` and the Iconoir `IconSet` context. Every migrated wrapper (`ui/Button`, `common/Modal`, …) reads this scope and branches internally; nothing above the shell needs to know it exists.

## 4. Icon system (`components/icons/`)

**Not yet built — Stage B.** See [ICONOIR_MIGRATION_MATRIX.md](ICONOIR_MIGRATION_MATRIX.md) for the full 219-icon mapping and the 16 custom SVGs needed. Planned shape:

```
components/icons/
  AppIcon.tsx     — semantic name, size token, tone, active state, outline/solid variant
  registry.ts     — semantic key → deep Iconoir import (iconoir-react-native/dist/regular/<Name>) or custom/<Name>
  iconSet.tsx     — IconSetContext: 'lucide' (default) | 'iconoir'
  tokens.ts       — ICON_SIZE {xs 12, sm 16, md 20, lg 24, xl 32}; stroke 1.75 regular / 2.1 bold (small sizes ≤16 use bold)
  types.ts        — AppIconComponent = ComponentType<{size?, color?, strokeWidth?}>, compatible with the ~20 files typed `LucideIcon` today
  custom/         — the 16 Expense/shared gap icons (Rupee, Receipt, ReceiptText, ReceiptIndianRupee, Target, PieChart, IdCard, Layers, CircleDot, CornerDownLeft, Delete, FileQuestion, PartyPopper, PawPrint, Baby, UserMinus)
```

**Why a registry, not a root import:** `iconoir-react-native`'s root barrel re-exports all 1,671 icons; a plain `import { Wallet } from 'iconoir-react-native'` would risk bundling the whole set on native (verified concern from Phase 0 — Metro doesn't tree-shake a CJS barrel the way a bundler with real tree-shaking would). The registry imports each icon from its own file (`iconoir-react-native/dist/regular/<Name>`), so only the icons Expense actually uses end up in the bundle. A guard test (Stage B) asserts `iconoir-react-native` is imported nowhere except `registry.ts`.

## 5. Component layering

```
Tamagui primitives (tamagui, @tamagui/*)      — never imported by screens directly
    ↓
components/ui/tamagui/*                        — config, theme, tokens, typography, provider (Stage B)
    ↓
components/ui/primitives/*  (NEW, Stage C)     — Badge, Avatar, Separator, Spinner, Tabs, Progress: Tamagui-only, no legacy twin
components/ui/{Button,Input,Card,Chip,…}.tsx   — SAME existing APIs; branch on SpendlyDesignScope (Stage C)
components/common/{Modal,Dialog,…}.tsx         — SAME existing APIs; branch on SpendlyDesignScope (Stage D)
lib/toast.tsx                                  — SAME existing facade; Expense renders via Tamagui Toast (Stage C)
components/ui/form/*  (NEW, Stage E)           — FormField (RHF Controller + Field), useZodForm
    ↓
Screens (app/(app)/**, components/<feature>/**) — import Spendly components only, never `tamagui` or `iconoir-react-native` directly
```

A guard test (Stage B, extended through later stages) asserts `tamagui` is imported only under `components/ui/**`, matching the "screens never import Tamagui directly" rule.

## 6. Toast (user-prioritized; see the full write-up in [TAMAGUI_FULL_COMPONENT_CATALOG.md §4](TAMAGUI_FULL_COMPONENT_CATALOG.md#toast--special-priority-user-requested-deep-dive))

- **Facade stays `lib/toast.tsx`.** `toast.success/error/info/warning(message, durationMs?)` keeps working for all 164 existing callers across all three products.
- **Rendering engine:** `@tamagui/toast`'s `toast()`/`<Toast>`/`useToasts` when the Expense design scope is active; the existing Gluestack-backed `ToastViewport` otherwise (Ganesh, Nutrition — unchanged).
- **New, additive capability:** an optional options object (`{ title, description, action, id }`) and `toast.loading`/`.promise` become available to Expense call sites that want them, without any existing call site needing to change.
- **One provider tree, not two.** The existing `ToastProvider`/`ToastHostContext`/`ToastSheetHost` plumbing (SPENDLY-708's sheet-routing fix) stays; it decides whether to render the Tamagui `<Toast>` root or the legacy viewport.
- **Verification before Stage C ships:** on-device TalkBack check of the Tamagui toast's announced role (the docs claim a live region, but Phase 1's lesson — "a successful import is not proof of behaviour" — applies directly here).

## 7. Accessibility baseline

Tracked per-component in the full catalog; the cross-cutting commitments for this design system:

- **Focus management** (Dialog/Sheet/Menu/Select) uses Tamagui's own `FocusScope`/`FocusGuards`/`Dismissable` machinery, not a hand-rolled trap — this is what the catalog's Stage D rows rely on for the SPENDLY-753 focus-trap requirement to survive the migration.
- **Keyboard:** Escape closes Dialog/Sheet/Popover/Menu on web (built into the adopted components); Tab order is kept sane by `FocusGuards` at the provider level.
- **Touch targets:** Spendly's existing `iconSize`/button-height tokens already meet common touch-target minimums; the Tamagui size tokens are mapped to the same values, not redefined smaller.
- **Reduced motion:** `theme/motion.ts`'s `useMotionReduced` stays the single source of truth; where a Tamagui animation needs a reduced-motion branch, it reads that hook rather than a separate Tamagui-only setting.
- **Screen reader labels:** icon-only buttons get an explicit accessible label (via `VisuallyHidden` or the platform a11y props), checked per screen during that screen's own device QA, not assumed from the component library.
- Nothing here is marked done until a stage actually ships it and its device QA confirms the specific behaviour — this section will carry **verified** / **unverified** tags once Stage C/D land, matching the discipline the Phase 1 compatibility report used.

## 8. What's deliberately NOT part of this system

- Charts (hand-built SVG, unrelated to this epic).
- Any change to Firestore schemas, rules, or financial calculation logic — ever, regardless of stage.
- Ganesh Seva and Nutrition Tracker's own component kits.
- The Tamagui optimizing compiler and any global Metro package-exports change (Phase 1 Approach A, explicitly rejected).

## 9. Open items carried from Stage A into later stages

- `components/icons/custom/` needs 16 hand-drawn SVGs before Stage G3 (money/ledger) can start — see the ICONOIR_MIGRATION_MATRIX.md priority list (4 are P0: Rupee, Receipt, ReceiptText, ReceiptIndianRupee).
- The Toast native-system-mode (`burnt`) must stay un-installed; re-confirm this at Stage C's dependency-pin check.
- `ContextMenu`'s native long-press behaviour is unverified (INVESTIGATE) — resolve before Stage D commits to it for any load-bearing interaction.
- `Tooltip` is web/desktop-only by nature (no native hover) — never make it the only way to reach information on phone.
