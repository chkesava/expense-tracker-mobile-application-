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

## Verification

- `npx tsc -p tsconfig.json --noEmit`: 0 errors.
- `npm test`: 674/9314 (2 pre-existing unrelated flaky timeouts under load — `readmodelSyncCore.test.ts`, `retiredSummaries.test.ts` — confirmed passing in isolation, same pattern every stage so far).
- Real-browser verification (headless Playwright, seeded local emulator): Dialog renders correctly via `appDialog.show` on a real Expense screen, 0 console errors, screenshot confirmed.

## Remaining for this stage

- `common/Modal` → `@tamagui/sheet` `Sheet` + `@tamagui/adapt` `Adapt` (centred `Dialog` at medium/expanded widths) — **highest-risk item in the whole epic** (77 consumers). Not started yet.
- `common/ActionMenuSheet` → `@tamagui/menu` `Menu` (wide web) / `@tamagui/sheet` `Sheet` (phone), via `Adapt`. Depends on the same Sheet/Adapt infrastructure as Modal — sequencing after Modal to avoid duplicating that work.
- New primitives: Select (fixing the Phase 1 raw-value display issue), Popover, Tooltip, Accordion.
- Catalog INVESTIGATE items (Collapsible, Slider, ToggleGroup, ListItem, Group, LinearGradient) — adopt where warranted.

Stopping here to report progress before taking on Modal, the highest-risk single change in the epic, per the plan's own flag.
