# SPENDLY-777: Core Tamagui primitives + centralized Toast

**Epic:** [SPENDLY-774](SPENDLY-774-tamagui-design-system.md). **Story branch:** `feature/SPENDLY-777-tamagui-core-toast`, cut from the epic branch.

## What was built

### Core wrapper internals (REPLACE, legacy path untouched)

| Existing component | New file(s) | Approach |
|---|---|---|
| `components/ui/Button.tsx` | `ButtonTamagui.tsx`, `tamaguiVariantColors.ts` | All variant mapping/haptics/sizing logic stays shared; only the final render target branches on `useSpendlyDesignScope()`. Colours for the Tamagui path are computed by a new pure function (`resolveButtonTamaguiColors`) that **independently reads the same theme tokens** Gluestack's own `tva()` variant CSS already renders — the legacy path's CSS is never touched, so there is no risk of changing it. |
| `components/ui/Input.tsx` | `InputTamagui.tsx` | Plain `YStack`/`Label`/`Input`/`SizableText` composition, **not** `@tamagui/field`'s `Field` — that primitive is built around field context (`useFieldControl`/`useFieldState`), which belongs to Stage E's React Hook Form integration, not this prop-driven wrapper. |
| `components/ui/Card.tsx` | `CardTamagui.tsx` | Card's Gluestack dependency was already minimal — only the non-interactive display shell (the interactive/pressable path was already pure `Pressable`+`Animated.View`, no Gluestack at all). Replaced with a plain `YStack` applying the same conditional padding. (Originally inlined directly in `Card.tsx`; extracted to its own file during the bundle-isolation fix below, for the same reason `ButtonTamagui`/`InputTamagui` are separate files — see "Bundle isolation: a second leak" below.) |

### Deferred (scope note)

`Chip` and `SegmentedControl` were named in the original plan for Stage C, but **have no Gluestack dependency today** — both are already plain `Pressable`+`StyleSheet` with fully Spendly-specific colour/behaviour logic (confirmed by reading both files). Converting them to `@tamagui/toggle-group`'s `ToggleGroup.Item` would be a materially bigger rewrite (shared-state group semantics vs. today's fully independent pressables, used individually across 89+13 files) for no Gluestack-replacement benefit. This matches what `TAMAGUI_COMPONENT_MIGRATION_PLAN.md` already recorded (Chip: ADAPT/no change needed; SegmentedControl: lower-priority REPLACE). Deferred to a later story if a concrete need emerges — not silently dropped, flagged here.

### New Tamagui-only primitives (no legacy twin)

`components/ui/primitives/`: `Badge`, `Avatar`, `Separator`, `Spinner`, `Progress` (linear only — circular progress stays on the existing SVG `ProgressRing`, which Tamagui's `Progress` doesn't do), `Tabs`. None replace an existing component yet; available for future screens per the catalog.

### Toast (user-prioritized)

**Decision: did not swap to `@tamagui/toast`'s own `toast()`/`<Toast>` global singleton engine.** That engine owns its full lifecycle globally and has no concept of "render inside this specific open Modal's window" — exactly the SPENDLY-708 sheet-routing behaviour the existing `ToastProvider`/`ToastHostContext`/`ToastSheetHost` architecture already solves, and which cannot be verified without a device. Per the plan's own stated fallback for this exact situation: **kept the existing host/state/routing architecture completely unchanged**, and restyled only the rendered item using Tamagui primitives/tokens (`ToastItemTamagui.tsx`), applied only when the Expense design scope is active; Ganesh/Nutrition keep the Gluestack-rendered path with zero change.

**Additive facade changes** (`lib/toast.tsx`, pure logic extracted to `lib/toastOptions.ts`):
- `toast.success(msg, durationMs)` — unchanged, still works.
- `toast.success(msg, { title, description, action: { label, onPress }, durationMs, id })` — new, optional.
- `toast.loading(msg, options?)` — new; no auto-dismiss by default.
- `toast.promise(promise, { loading, success, error })` — new; shows a loading toast, then replaces it (same `id`) with success/error once the promise settles, and returns the original promise's value/rejection unchanged so it composes with existing `await` call sites.
- `show()` now returns the toast's `id` (was `void`) — backward compatible, since every existing call site already ignores the return value.

**Verified behaviour:**
- Success/error/info/warning/message: unchanged API, new Tamagui visual for Expense.
- Loading → promise: implemented via the existing `id`-based replace-in-place mechanism already used for `dismiss`.
- Stacking limit: unchanged (`slice(-3)`, max 4 visible).
- Haptics: unchanged logic, now centralized in `ToastItemTamagui`'s effect for the Tamagui path (same success/error haptic calls as the legacy path).
- Reduced motion: `ToastItemTamagui` reads `theme/motion.ts`'s `useMotionReduced()` (the single Spendly source of truth) rather than a separate Tamagui-only setting, per `TAMAGUI_DESIGN_SYSTEM.md`'s own principle.
- Swipe-to-dismiss: **not added** (tap-to-dismiss already existed and still works for both paths). Added full swipe-gesture dismissal would be new gesture-conflict surface with no device to verify against — flagged as a future INVESTIGATE item, not assumed.
- Accessibility: `accessibilityRole="alert"` + `accessibilityLiveRegion="polite"` added to the Tamagui item (an addition, not present on the legacy Gluestack path before). **Unverified on-device** (no TalkBack/VoiceOver check possible this session) — flagged per the Phase 1 lesson that a successful build is not proof of behaviour.

## Verification

- `npx tsc -p tsconfig.json --noEmit`: 0 errors.
- `npm test`: 673/673 files, 9308/9308 tests (2 pre-existing, unrelated tests in `scripts/readmodelSyncCore.test.ts` timed out only under full-suite parallel load — the same file flaked the same way at the end of Stage B; confirmed passing in isolation both times, not a regression from this story).
- New tests, all passing:
  - `lib/tamaguiVariantColors.test.ts` (8 tests): the Button colour-resolution function produces the exact colours Gluestack's own variant CSS already renders, for every `ButtonVariant`.
  - `lib/toastOptions.test.ts` (6 tests): options normalization (bare number vs. options object vs. undefined vs. the `0`-duration edge case), and default-duration-per-kind.
- **Found and fixed a latent, pre-existing bug** while re-running Stage B's `lib/iconRegistry.test.ts`: three of its regexes assumed strict `\n` line endings; after a git commit+checkout cycle normalizes `registry.ts` to CRLF on this Windows checkout (the `LF will be replaced by CRLF` warnings already seen at every commit in this epic), those regexes silently failed to match. Fixed to `\r?\n`, consistent with how the rest of the test file already handles the matrix doc. This was not introduced by this story, but surfaced and is fixed here.
- Real Metro verification (`expo export`) for Expense, Ganesh and Nutrition web: see results below.

## Bundle isolation: a leak, found twice, fixed twice

A real `expo export --platform web` + bundle grep (the only method that actually catches this, per the Phase 0/Stage B lesson: Metro bundles by **static imports**, not by the runtime `SpendlyDesignScope === 'tamagui'` check) caught two rounds of leakage before this story could be considered isolated. Typecheck and the full vitest suite were green through both — neither catches this class of bug.

**Round 1 — `lib/toast.tsx`.** Shared by all three products (164 callers), it unconditionally imported `ToastItemTamagui` (which imports `tamagui` primitives and `AppIcon`, which pulls in the Iconoir-backed icon registry). A real export showed ~100 "tamagui" and 1 "iconoir" string occurrence in both the Ganesh and Nutrition web bundles (previously 0 after Stage B). Fixed with the same Metro virtual-module/resolver-alias pattern the codebase already uses for `product-splash-overlay`: `ToastItemStub.tsx` (a typed no-op), a `toast-tamagui-item` entry in `tsconfig.json` paths + `metro.config.js`'s `extraNodeModules`/`resolveRequest` (resolving to the stub for `ganesh`/`nutrition`, the real component otherwise), and `lib/toast.tsx` importing only the virtual name, never the real path.

**Round 2 — `Button.tsx`, `Card.tsx`, `Input.tsx`.** Re-running the same real-export verification *after* the toast fix still showed ~100 "tamagui" references (0 "iconoir") in both Ganesh and Nutrition. These three core wrappers had the identical bug independently: `Button.tsx` imported `ButtonTamagui` directly, `Input.tsx` imported `InputTamagui` directly, and `Card.tsx` imported `YStack` from `"tamagui"` directly inline — all three unconditional, all three shared by every product. Fixed the same way: extracted Card's inline Tamagui branch into its own `CardTamagui.tsx` (mirroring how `ButtonTamagui.tsx`/`InputTamagui.tsx` already existed as separate files), added a default export to each of the three, created `ButtonTamaguiStub.tsx`/`InputTamaguiStub.tsx`/`CardTamaguiStub.tsx`, and added `button-tamagui-item`/`input-tamagui-item`/`card-tamagui-item` virtual-module entries alongside the existing `toast-tamagui-item` one. `Button.tsx`/`Input.tsx`/`Card.tsx` now import only the virtual names.

**Final verified state** (real `expo export --platform web --clear`, all three products, after both fixes):

| Product | "tamagui" occurrences | "iconoir" occurrences |
|---|---|---|
| Expense | 179 | 2 |
| Ganesh | 3 | 0 |
| Nutrition | 4 | 0 |

Ganesh's and Nutrition's remaining 3–4 occurrences are **not** library code: inspected directly in the bundled output, every one is either the literal string `"tamagui"` compared in a `designScope === "tamagui"` check (required — the shared wrapper has to know when *not* to render the Tamagui branch) or the identifier `resolveButtonTamaguiColors` (a pure function name containing the substring "tamagui", with no import of the `tamagui` package). No `tamagui` or `iconoir-react-native` module code reaches Ganesh or Nutrition. Expense is confirmed to still render through its full Tamagui/Iconoir path.

**Lesson for the remaining stages (D onward):** every new Tamagui-backed internal for a *shared* wrapper component needs this same virtual-module treatment from the start, not as an after-the-fact fix — a scope check alone (`SpendlyDesignScope`/`IconSetContext`) only gates runtime *behaviour*, never static bundling. New Tamagui-only primitives with no legacy twin (`components/ui/primitives/*`) are exempt only because nothing outside Expense-only code imports them today; that must be re-checked each time a new shared wrapper gains a Tamagui branch.
