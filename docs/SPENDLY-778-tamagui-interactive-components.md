# SPENDLY-778: Interactive Tamagui components (Dialog, Sheet, Menu, Select, Popover, Tooltip, Accordion)

**Epic:** [SPENDLY-774](SPENDLY-774-tamagui-design-system.md). **Story branch:** `feature/SPENDLY-778-tamagui-interactive-components`, cut from the epic branch.

## Progress so far

### Dialog (done)

| Existing component | New file(s) | Approach |
|---|---|---|
| `components/common/Dialog.tsx` | `DialogTamagui.tsx` (+ `DialogTamaguiStub.tsx`, `dialog-tamagui-item` virtual module) | Same public API (`isOpen`/`onClose`/`title`/`description`/`children`/`actions`/`actionsLayout`/`dismissible`); Tamagui's `AlertDialog` (`open`/`onOpenChange` instead of `isOpen`/`onClose` — adapted at the call site, not changed in the public API). The one Ganesh consumer (`app/(ganesh)/seva/[id].tsx`) stays on the legacy path, protected by the same virtual-module bundle-isolation pattern used for Button/Input/Card/Toast in Stage C — applied **from the start** this time, not as an after-the-fact fix. |

### Second provider-placement bug, found and fixed proactively

Stage C's toast bug (`ToastProvider` mounted outside `SpendlyDesignScope`'s boundary) turned out not to be unique. `providers/AppDialogProvider.tsx` — which backs `appDialog.alert`/`show`/`actionMenu`, 54+ call sites — has the identical shape: mounted in `app/_layout.tsx` as a sibling of the router outlet, rendering its `Dialog`/`ActionMenuSheet` there too. Confirmed live *before* reporting Dialog as done (not after a user bug report this time): navigating to a transaction's delete-confirmation (`appDialog.show(...)` in `app/(app)/transactions/[id].tsx`) rendered the legacy Gluestack dialog even on an Expense screen with the Tamagui scope active.

One screen outside the Expense shell — `app/payment/[slug].tsx` — still calls `appDialog.alert`, so the provider couldn't simply be relocated into `app/(app)/_layout.tsx` wholesale. Fixed with the same host-registration shape as `ToastSheetHost` (SPENDLY-708/777), simplified since there's no nested-sheet stacking need here: `AppDialogProvider` now exposes its render state via context and tracks whether a shell-level host has taken over; a new `AppDialogShellHost`, mounted once inside `app/(app)/_layout.tsx`'s `SpendlyDesignScope` boundary, takes over rendering the alert/menu for every Expense screen, while the root-level render stays as the correct (legacy) fallback for `app/payment/[slug].tsx`.

**Verified**, not assumed: navigated directly to a transaction detail page (`/transactions/<id>?kind=expense`) via the seeded local emulator and clicked "Delete transaction." The rendered dialog's `role="alertdialog"`, Tamagui's `tm-paragraph` class, and exact inline styles (`border-radius: 20px`, `padding: 24px`, `max-width: 400px`, `width: 90%`) match `DialogTamagui.tsx` precisely — confirmed via DOM inspection and a screenshot. 0 console errors. (The deletion itself was never triggered — only the confirmation dialog was opened and inspected.)

### Modal (done — highest-risk item in the epic, 77 consumers)

| Existing component | New file(s) | Approach |
|---|---|---|
| `components/common/Modal.tsx` | `ModalTamagui.tsx` (+ `ModalTamaguiStub.tsx`, `modal-tamagui-item` virtual module) | Same public API (`isOpen`/`onClose`/`title`/`children`/`maxHeight`/`density`/`footer`). Every computed value — `sheetMaxHeight`, `asDialog`, keyboard/safe-area adjustments — stays computed once in `Modal.tsx` exactly as before; `ModalTamagui.tsx` only swaps which primitive renders the result. Renders Tamagui's plain `Dialog` (not `AlertDialog` — a sheet is not an alert) for the desktop "asDialog" case, reusing Modal's own existing SPENDLY-559 decision (`sheetPresentationOf(layout)`), not Tamagui's own `Adapt` breakpoint system — kept so the switch-over point can't drift from the legacy path's. Renders `Sheet` (`snapPointsMode="constant"`, pre-resolved pixel height) for the bottom-sheet case. `ToastSheetHost` (SPENDLY-708) stays mounted in both branches so toasts raised while the sheet is open still show above it. |

Moved `DialogTamagui.tsx`/`DialogTamaguiStub.tsx` (and the new `ModalTamagui.tsx`/`ModalTamaguiStub.tsx`) into `components/ui/` — caught immediately by `lib/iconRegistry.test.ts`'s existing import-location guard ("imports tamagui only from `components/ui/**` or the documented dev-only sandbox"), not discovered later. Consistent with Stage C's Button/Card/Input precedent; the public `Dialog.tsx`/`Modal.tsx` wrappers stay in `components/common/` unchanged.

**Verified**, both render paths independently, via the seeded local emulator:
- Desktop ("asDialog"): opened the real Add Transaction flow. Rendered dialog's inline styles (`border-radius: 20px`, `max-width: 560px` matching `SPENDLY_DIALOG_MAX_WIDTH`) and header match `ModalTamagui.tsx` exactly.
- Mobile/narrow viewport (bottom sheet): opened a real sheet, confirmed via Tamagui Sheet-specific markers (`data-sheet-background`, `translateY` slide position, top-only rounded corners) and a full screenshot showing the Add Transaction sheet rendering correctly end to end (handle, header, tabs, amount input, category/account cards, date field).
- 0 console errors in both.

### ActionMenuSheet — no change needed, already works

Read `components/common/ActionMenuSheet.tsx` before touching it: it's composed entirely from `Modal` + plain React Native `Pressable`/`View`/`Text` — nothing Gluestack-specific at all. The original plan's note ("`@tamagui/menu` `Menu` (wide web) / `Sheet` (phone), via `Adapt`") described an aspirational upgrade the *legacy* implementation never actually had either — it already just defers all responsive behaviour to `Modal`'s own SPENDLY-559 `asDialog` split. Since `Modal` is migrated, `ActionMenuSheet` already renders via Tamagui automatically, with **zero code changes**.

**Verified**, not assumed: opened a real account's "Account actions" menu (`appDialog.actionMenu` path, via `AppDialogShellHost`) on the seeded local emulator. Rendered menu's title, header and inline styles match `ModalTamagui.tsx`'s dialog branch exactly, action rows render correctly (plain `Pressable`s need no migration). 0 console errors.

### New primitives: Select, Popover, Tooltip, Accordion (done)

Added to `components/ui/primitives/` (Tamagui-only, no legacy twin — same precedent as Stage C's Badge/Avatar/Separator/Spinner/Progress/Tabs, so no virtual-module isolation needed; nothing outside Expense-only code imports them).

- **Select**: fixes the Phase 1 POC's own raw-value display bug (`docs/ui-modernization/TAMAGUI_POC_RESULTS.md`) — `Select.Value`'s default child text is the raw `value` string, not a human label. This wrapper always computes the matched item's `label` from the `items` list and renders that explicitly as `Select.Value`'s children, never the raw value.
- **Popover**, **Tooltip**, **Accordion**: thin wrappers matching the established style (explicit theme values via plain style props, no `$token` shorthand — this app runs Tamagui without the compiler).
- Several props (`enterStyle`/`exitStyle` on Popover/Tooltip/Accordion.Content, `iconAfter`/`index` on Select.Trigger/Item, `style`/`zIndex` on Select.Content) aren't available on these component types under strict typing without the compiler — same class of issue as `DialogTamagui.tsx`/`ModalTamagui.tsx`'s earlier `enterStyle`/`exitStyle` fixes. Dropped rather than cast around; no animation on open/close for these four, matching the "no compiler" constraint already documented for the whole epic.
- Verified via `npx tsc -p tsconfig.json --noEmit` only (0 errors) — consistent with Stage C's own precedent for primitives with zero live consumers yet (Badge/Avatar/etc. were typecheck-only verified too, for the same reason).

### Catalog INVESTIGATE items — resolved

`docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md` had already decided these, not left genuinely open — re-read before guessing at a use case:

| Item | Catalog decision | Action taken |
|---|---|---|
| `Collapsible` | **ADOPT**, Stage D — a single expand/collapse region where `Accordion`'s multi-section semantics are overkill (e.g. "show more") | New primitive, `components/ui/primitives/Collapsible.tsx` |
| `Slider` | **ADOPT**, Stage D — real fit for budget/goal amount sliders | New primitive, `Slider.tsx` (single-value; Tamagui's own is range-capable via a value array — widen this, don't duplicate it, if a range need shows up) |
| `ToggleGroup` | **ADOPT**, Stage D — noted as a replacement *candidate* for `ui/SegmentedControl`/`RangeSegmentedControl` | New primitive, `ToggleGroup.tsx`, **available for a future screen, not a forced replacement**: both existing components are already plain `Pressable`+`StyleSheet` with fully Spendly-specific logic and no Gluestack dependency (the same reason Stage C deferred converting them) — across 89+13 files, with no engine-swap benefit. Converting them now would be exactly the "parallel system without a demonstrated need" CLAUDE.md warns against. |
| `Group` (`XGroup`/`YGroup`) | **ADOPT**, Stage D — merges adjacent children's corners for a segmented-control-style visual | New primitive, `Group.tsx`, same "available, not forced" note as `ToggleGroup` |
| `ListItem` | **ADOPT**, but explicitly **Stage F+** in the catalog, not D | Correctly out of scope for this stage; revisit once a Stage F+ screen needs the "icon/title/subtitle/trailing/chevron" row pattern |
| `LinearGradient` | **SKIP** — Spendly already uses `expo-linear-gradient` directly (15 files); adopting Tamagui's own in parallel would be two gradient implementations for no benefit | No action; correctly a non-issue |

Collapsible/Slider/ToggleGroup/Group verified via `npx tsc -p tsconfig.json --noEmit` only (0 errors) — same precedent as Select/Popover/Tooltip/Accordion: new primitives with no live consumer yet.

## Verification

- `npx tsc -p tsconfig.json --noEmit`: 0 errors.
- `npm test`: 674 files / 9314 tests, all green (no flakes this run).
- Real-browser verification (headless Playwright, seeded local emulator) for every item with a live consumer: Dialog, Modal (both branches), ActionMenuSheet. 0 console errors across all of them.

Stage D's core scope (Dialog, Modal, ActionMenuSheet, all catalog items the plan called for) is complete. Awaiting approval to merge into the epic branch and start Stage E (Forms).
