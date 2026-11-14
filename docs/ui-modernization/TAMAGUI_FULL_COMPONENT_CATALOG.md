# Tamagui v3 Full Component Catalog (Phase 2, Stage A)

| | |
|---|---|
| Date | 2026-11-15 |
| Scope | Docs only. No code changed. SPENDLY-775. |
| Installed version | `tamagui@3.3.3`, `@tamagui/config@3.3.3` (exact pins, no compiler). |
| Method | Every row is checked against the **installed package's actual `.d.ts` exports** (`node_modules/@tamagui/*/types/*.d.ts`, 104 packages scanned), not guessed from memory or marketing copy. Where the official docs (tamagui.dev/ui/*) were reachable, their category names and platform notes are folded in; several `/ui/<category>` sub-pages 404 on the current site (only `/ui/intro` and `/ui/stacks` resolved) and the component doc pages (`/docs/components/*`) were used instead for Sheet and Toast specifically. The installed `.d.ts` files are the authoritative source throughout — they reflect exactly what `tamagui@3.3.3` ships, which is what the app will run. |
| Companion | [TAMAGUI_COMPONENT_MIGRATION_PLAN.md](TAMAGUI_COMPONENT_MIGRATION_PLAN.md), [ICONOIR_MIGRATION_MATRIX.md](ICONOIR_MIGRATION_MATRIX.md), [TAMAGUI_DESIGN_SYSTEM.md](TAMAGUI_DESIGN_SYSTEM.md) |

**Decision key**
- **ADOPT** — use directly (styled via Spendly tokens/theme), no bespoke behaviour needed.
- **CUSTOMIZE** — use the primitive, but it needs Spendly-specific styling/variants beyond the default theme (still "the same component", not a fork).
- **COMPOSE** — not a component on its own; combine 2+ Tamagui primitives to build a Spendly pattern (e.g. a stat tile).
- **INVESTIGATE** — plausible value, but unverified behaviour (native sheet modes, Burnt toast, a cross-platform gap) that needs a spike before committing a stage to it.
- **SKIP** — not used, with a stated reason (no Spendly use case, redundant with an existing primitive, or a platform/behavioural blocker).

Every row that recommends adoption maps to a Stage in the epic (B foundation, C core+toast, D interactive, E forms) — see the **Stage** column.

---

## 1. Base / Layout

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `XStack` / `YStack` / `ZStack` | `@tamagui/stacks` | Flex row/column/overlap containers; every Tamagui layout is built from these | Web, iOS, Android (wraps `View`) | Direct replacement for the ad hoc `<View style={{flexDirection:...}}>` used everywhere today; the dashboard primitives, `PageShell`, cards, list rows all compose from these | **ADOPT** | B (foundation primitive), used from C onward |
| `Spacer` | `@tamagui/spacer` | Fixed/flex gap element | All | Rarely needed once `gap` is used on stacks (Tamagui v3 supports `gap` natively); keep for the few places a one-off spacer reads clearer than a gap prop | **ADOPT** (minor use) | C |
| `ScrollView` | `@tamagui/scroll-view` | Themed wrapper over RN `ScrollView` with Tamagui style props | All | `PageShell`/`PageListStateScroll` already wrap RN ScrollView; **not replaced** — those own the #307/#308 responsive/scroll-position work and must not be touched for Tamagui's sake alone | **SKIP** (for now) | — |
| `Group` (`XGroup`/`YGroup`) | `@tamagui/group` | Groups children so adjacent corners/borders merge (segmented-control-style visual grouping) | All | A real fit for button groups and the existing `SegmentedControl`/`RangeSegmentedControl` visual pattern (rounded ends, shared borders) | **ADOPT** | D |
| `Separator` | `@tamagui/separator` | Themed horizontal/vertical rule | All | Replaces the ad hoc `<View style={{height:1, backgroundColor:...}}>` dividers across lists, sheets and settings sections | **ADOPT** | C |
| `Surface` | `tamagui` (core components) | A themed, elevated surface wrapper (background/border/radius from theme) | All | Candidate base for `ui/Card`'s outlined/elevated/filled/tonal variants — see migration plan | **CUSTOMIZE** | C |
| `FocusScope` | `@tamagui/focus-scope` | Traps and restores keyboard focus within a subtree (web) | Web (native is largely a no-op) | Directly addresses the Phase 1 finding that `common/Modal`'s SPENDLY-753 focus-trap fix needs to survive the Sheet/Dialog migration; use it inside Dialog/Sheet internals rather than re-implementing focus trapping | **ADOPT** | D |
| `FocusGuards` (`@tamagui/focus-guard`) | `@tamagui/focus-guard` | Inserts sentinel DOM nodes so Tab order wraps correctly around portalled content (web) | Web only | Pairs with `FocusScope`; mount once near the app root alongside the Tamagui provider | **ADOPT** | D |
| `RovingFocusGroup` | `@tamagui/roving-focus` | Arrow-key roving `tabIndex` management for a group of items (used internally by Tabs/RadioGroup/ToggleGroup) | Web (keyboard), all platforms for the behaviour model | Spendly doesn't need to use this directly — it's already wired into `Tabs`, `RadioGroup`, `ToggleGroup` | **SKIP** (internal to adopted components) | — |
| `Dismissable` / `useDismissableLayersAbove` | `@tamagui/dismissable` | Backs "click outside to close" / layered-dismiss behaviour for Popover, Dialog, Sheet, Menu | All | Internal to the adopted overlay components; no direct Spendly usage | **SKIP** (internal) | — |

## 2. Typography

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `Text` | `@tamagui/core` (re-exported by `tamagui`) | The lowest-level styled text primitive | All | Base for the others; screens use the higher-level ones below, not `Text` directly | **ADOPT** (as a base, not surfaced) | B |
| `SizableText` | `@tamagui/text` | Text with a `size` token (`$1`…`$10`) instead of a raw `fontSize` | All | Maps cleanly onto Spendly's `type` scale (titleL/M/S, bodyL/M/S, labelL/M/S) via `components/ui/tamagui/typography.ts` | **ADOPT** | B |
| `Paragraph` | `@tamagui/text` | Body-copy text with sensible line-height defaults | All | Replaces plain `<Text>` for descriptions, helper text, empty-state copy | **ADOPT** | B |
| `H1`–`H6` / `Heading` | `@tamagui/text` | Semantic heading levels, each a `styled(Text)` | All (web emits real `<h1>`–`<h6>`, a11y win) | Screen titles, section titles (`PageHeader`'s title slot, settings section headers) | **ADOPT** | B/F |
| `Em` / `Strong` / `Span` | `@tamagui/text` | Inline emphasis wrappers | All | Minor; occasional inline emphasis inside `Paragraph` (e.g. "**3 days** left") | **ADOPT** (minor use) | F+ |

## 3. Forms

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `Button` (+`ButtonFrame`/`ButtonIcon`/`ButtonText`) | `@tamagui/button` | Themed pressable with `size`, `variant` (`outlined`, `quiet`), `circular`, loading via composition | All | Backs `components/ui/Button.tsx` internals in Tamagui scope; its existing `variant`/`size` prop surface is preserved, mapped onto Tamagui's `variant`/`size` under the hood | **CUSTOMIZE** | C |
| `Input` / `TextArea` | `@tamagui/input` | Themed single/multi-line text entry, `size` token | All | Backs `ui/Input.tsx`; `TextArea` is new (Spendly has no existing multi-line field primitive — used in note/description fields) | **ADOPT** (`TextArea` new), **CUSTOMIZE** (`Input`) | C |
| `Label` | `@tamagui/label` | Associates a text label with a form control (`htmlFor`/`id`, web `<label>`) | All (real a11y association on web) | Pairs with `Field`/`FormField` (Stage E); replaces ad hoc `<Text>` above inputs | **ADOPT** | E |
| `Field` (+`FieldLabel`/`FieldDescription`/`FieldError`) | `@tamagui/field` | A labelled control with description/error slots and `aria-describedby`/`aria-invalid` wiring built in | All | This is the exact shape Stage E's "accessible error/helper text, invalid state" requirement asks for — don't hand-roll it; wrap `Field` as Spendly's `FormField` | **ADOPT** | E |
| `Form` (+`FormTrigger`) | `@tamagui/form` | Wraps a set of fields, handles submit-on-Enter and a submit trigger | All | Thin wrapper; Spendly's `useZodForm`/RHF `handleSubmit` stays the actual submit logic — `Form` just gets the Enter-to-submit and focus semantics for free | **ADOPT** | E |
| `Checkbox` (+`CheckboxIndicator`) | `@tamagui/checkbox` | Themed checkbox, `checked`/`indeterminate` | All | New primitive — Spendly has no dedicated checkbox today (closest is ad hoc toggle rows); settings and split-bill "select participants" UI are candidates | **ADOPT** | C |
| `Switch` (+`SwitchThumb`) | `@tamagui/switch` | Themed on/off toggle | All | New primitive — today's settings screens use raw RN `Switch` with manual theming; replaces that | **ADOPT** | C/F |
| `RadioGroup` (+`RadioGroupItem`/`Indicator`) | `@tamagui/radio-group` | Themed single-choice group with roving focus | All | New; candidate for period pickers, palette/theme-mode choice, settings radio rows | **ADOPT** | D |
| `Select` (+`Trigger`/`Value`/`Content`/`Viewport`/`Item`/`Adapt`) | `@tamagui/select` | Themed dropdown; `Select.Adapt` swaps to a `Sheet` on narrow widths | Web (native dropdown), native (adapts to a Sheet) | Fixes the Phase 1 POC bug directly: pass `textValue`/an explicit label per item so the trigger never shows the raw value. Candidate for account pickers, category selects, period selects | **ADOPT**, with the explicit-label fix from Phase 1 | D |
| `Slider` (+`Thumb`/`Track`/`Active`/`Range`) | `@tamagui/slider` | Themed single or range slider | All | New; a real fit for budget/goal amount sliders and date-range pickers if the Phase 0 catalog's Stage A "Investigate" items pan out | **ADOPT** | D |
| `ToggleGroup` | `@tamagui/toggle-group` | Single/multi-select segmented control, roving focus, `Group`-aware corner merging | All | Direct replacement candidate for `ui/SegmentedControl` and `RangeSegmentedControl` — see migration plan | **ADOPT** | D |
| `Progress` (+`ProgressIndicator`) | `@tamagui/progress` | Themed determinate progress bar | All | Budget/goal progress bars (`BudgetParts.ProgressRing` is a *ring*, which Progress doesn't do — keep the SVG ring, adopt `Progress` for linear bars elsewhere) | **ADOPT** (linear only) | C |
| `useSwitch` / `useRadioGroup*` / `useCheckbox` (headless) | `*-headless` packages | Unstyled logic-only hooks that the styled components above are built from | All | No direct use — Spendly consumes the styled components, not the headless hooks, unless a future case needs materially different visuals from the same interaction model | **SKIP** (use the styled component instead) | — |

## 4. Panels (overlays)

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `Dialog` (+`Trigger`/`Portal`/`Overlay`/`Content`/`Title`/`Description`/`Close`) | `@tamagui/dialog` | Modal dialog with built-in focus trap and Escape-to-close (web) | All | Backs `common/Dialog.tsx`'s internals; keeps the `appDialog` imperative host API unchanged | **CUSTOMIZE** | D |
| `AlertDialog` (+parts) | `@tamagui/alert-dialog` | A `Dialog` variant that requires an explicit action (can't dismiss by clicking outside) — matches "are you sure?" semantics | All | A better semantic fit than plain `Dialog` for destructive confirmations (delete transaction, sign out) — note this in the migration plan as the AlertDialog target, not Dialog, for those call sites | **ADOPT** | D |
| `Sheet` (+`Overlay`/`Handle`/`Container`/`Background`/`ScrollView`/`Controlled`) | `@tamagui/sheet` | Draggable bottom sheet with snap points; `modal` renders at the app root | Web and native both work; **native iOS has an opt-in `native` prop using the system sheet renderer, which drops `useAnimatedPosition`/`onTransition`** (verified from tamagui.dev/docs/components/sheet) | Backs `common/Modal.tsx`'s internals — **do not use the native iOS system-sheet mode**; keep Tamagui's own JS-driven sheet on all platforms so `useAnimatedPosition`/custom transitions stay available and behaviour matches web. Android "modal mode needs manual context propagation since RN doesn't support portals" — covered by Tamagui's own `PortalProvider`, already mounted by `TamaguiProvider` | **CUSTOMIZE** | D |
| `Popover` (+`Trigger`/`Content`/`Arrow`/`Anchor`/`Close`) | `@tamagui/popover` | Floating anchored panel (uses `@tamagui/floating`/Floating UI positioning) | Web (hover/anchor positioning is richest there); native falls back to a modal-style presentation | Replaces ad hoc inline info popups (e.g. "why is this different" explainer bubbles); the account/stat info bubbles are candidates | **ADOPT** | D |
| `Tooltip` (+`TooltipSimple`) | `@tamagui/tooltip` | Hover/focus tooltip (built on Popover) | **Web only in practice** — tooltips are a hover-driven affordance; native has no hover state, so this is a web/desktop enhancement, not a phone pattern | Desktop-web-only labels (e.g. truncated table headers, icon-only buttons) — never load-bearing on phone, since there's no hover there | **ADOPT** (web/desktop scope only) | D |
| `Accordion` | `@tamagui/accordion` | Expand/collapse list of sections, single or multiple open | All | FAQ-style help content, and a better fit than ad hoc `useState`-driven collapse for the settings "About" section or report detail breakdowns | **ADOPT** | D |
| `Collapsible` (+`Trigger`/`Content`) | `@tamagui/collapsible` | A single expand/collapse region (what `Accordion` is built from) | All | For a single collapsible block where `Accordion`'s multi-section semantics are overkill (e.g. "show more" on a long description) | **ADOPT** | D |
| `Tabs` (+`List`/`Tab`/`Content`) | `@tamagui/tabs` | Themed tab bar with roving focus and an animated indicator | All | Direct replacement candidate for `accounts/AccountSectionTabs`, `ledger/LedgerSectionTabs`, `portfolio/*Tab` and the Money screen's Journal/Accounts/Cards/… row — see migration plan | **ADOPT** | C |
| `Toast` (+`toast()`/`useToasts`/`useToastItem`) | `@tamagui/toast` | sonner-style toast system: `toast.success/error/warning/info/loading`, `toast.promise`, swipe-to-dismiss, stacking, 4000ms default duration, max 4 visible | All (in-app view by default on every platform; an **optional** native-system-toast mode via the `burnt` package is **not** a dependency of `@tamagui/toast` — it's not pulled in unless separately installed, confirmed from `@tamagui/toast`'s `package.json`) | This is the "special priority" item — see Stage C and the Toast section below. **Never enable the native-system-toast mode** (it would need installing `burnt`, which is out of scope and would bypass Spendly's own theming) | **ADOPT** | C |

### Toast — special priority (user-requested deep dive)

Verified from the installed `@tamagui/toast@3.3.3` types (`ToastState.d.ts`, `ToastComposable.d.ts`) and `tamagui.dev/docs/components/toast`:

- **API shape:** `toast(title, options?)`, with typed shortcuts `toast.success`, `.error`, `.warning`, `.info`, `.loading`, and `.promise(promiseOrFn, { loading, success, error })` that transitions a single toast through loading → success/error automatically. `toast.dismiss(id?)` dismisses one or all.
- **Options (`ExternalToast`):** `description`, `duration`, `action` / `cancel` (`{ label, onClick }`), `id` (to replace/update an existing toast), `onDismiss`, `onAutoClose`.
- **Root (`Toast` component) props:** `position` (`'top-left'…'bottom-right'`), default duration 4000ms, a visible-at-once limit (default 4 — matches Spendly's existing cap of 4 in `lib/toast.tsx`), swipe direction.
- **Dismissal:** manual (close button / tap), auto (duration timeout), and swipe — **horizontal on web, vertical on native** (chosen specifically to avoid colliding with Android's back-gesture swipe).
- **Stacking:** multiple toasts stack and the stack "expands" on hover (web) — matches the `.slice(-3)` queueing behaviour `lib/toast.tsx` already has, but handled by the library instead of hand-rolled.
- **Accessibility:** `Toast.Viewport` takes an accessibility label; the toast root is a live region. Verify the actual announced role on Android (TalkBack) during Stage C's device QA — this is **INVESTIGATE**, not assumed, since "accessible by default" claims always need an on-device check per the Phase 1 lesson (a successful import ≠ proven behaviour).
- **No native dependency pulled in.** `@tamagui/toast`'s own `package.json` lists no dependency on `burnt`; the "real iOS/Android system toast" mode referenced in the docs requires that package to be installed separately and opted into with `<Toast native>` — **not used here**.

**Conclusion:** Tamagui's Toast is a genuine superset of `lib/toast.tsx`'s current feature set (adds promise-toasts, actions, per-toast duration override, swipe-to-dismiss) and keeps the same max-4-visible shape. It is **ADOPT**ed as the rendering/animation engine behind the existing facade — see the migration plan and Stage C's design.

## 5. Menus

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `Menu` | `@tamagui/menu` | A dropdown action menu, triggered by press (built on `Popover`/`Adapt`) | Web-first pattern; adapts to a Sheet on narrow/native via `Adapt`, same mechanism as `Select` | Replaces `common/ActionMenuSheet`'s **wide-web** presentation (the plan already calls for Menu on wide web / Sheet on phone — this is exactly that `Adapt` boundary) | **ADOPT** | D |
| `ContextMenu` | `@tamagui/context-menu` | Right-click (web) / long-press (native) contextual menu | Web: right-click. Native: long-press, where supported by the underlying gesture wiring — **INVESTIGATE** exact native long-press behaviour before relying on it for anything load-bearing | Secondary actions on desktop web list rows (e.g. right-click a transaction row for "duplicate"/"split") — a desktop-web enhancement, not a required interaction path | **INVESTIGATE** | D |

## 6. Content

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `Avatar` (+`AvatarImage`/`AvatarFallback`) | `@tamagui/avatar` | Themed image-with-fallback circle/shape | All | User/account initials, split-bill participant avatars, committee-style people lists | **ADOPT** | C |
| `Card` (+`CardHeader`/`CardFooter`/`CardBackground`) | `@tamagui/card` | Themed elevated/outlined surface with header/footer slots | All | Backs `ui/Card.tsx`'s internals — its existing `variant`/`elevation`/`density`/empty-state props are preserved on top | **CUSTOMIZE** | C |
| `Image` | `@tamagui/image` | Themed image wrapper (not a replacement for `expo-image`'s caching/perf) | All | Only where a plain themed `<Image>` frame is wanted (e.g. inside `Avatar`); `expo-image` stays for photo-heavy use (receipts, documents, goal photos) per the "no change to expo-image" constraint | **COMPOSE** (thin wrapper only, not a cache/perf replacement) | — |
| `ListItem` (+`ListItemTitle`/`Subtitle`/`Text`) | `@tamagui/list-item` | Themed pressable row: leading/title/subtitle/trailing slots | All | Direct match for the common "icon, title, subtitle, trailing value, chevron" row pattern used across accounts, transactions, settings — candidate to replace many bespoke row components once Stage F+ screens adopt it | **ADOPT** | F+ |

## 7. Functional

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `Adapt` (+`AdaptParent`/`Contents`) | `@tamagui/adapt` | Declaratively swaps a component's presentation (e.g. Select/Menu → Sheet) below a media-query breakpoint | All | The mechanism behind every "Sheet on phone, Dialog/Menu on wide web" decision in this catalog — used inside `Select`, `Menu`, `Dialog` compositions, not called directly by screens | **ADOPT** (infrastructure) | D |
| `Anchor` | `tamagui` (core views) | A themed link (renders `<a>` on web) | Web only (native renders as a pressable `Text`, no real navigation semantics) | External links (e.g. "View on NSE", support links) — minor | **ADOPT** (minor use) | F+ |
| `Portal` / `PortalProvider` / `PortalHost` | `@tamagui/portal` | Renders children at a different point in the tree (root-level), with named hosts | All (native via a view-registry since RN "doesn't support portals" natively — confirmed in the Sheet docs) | Already mounted automatically by `TamaguiProvider` (it wraps a `PortalProvider` internally, per the Phase 1 report). Screens never call this directly | **ADOPT** (infrastructure, not surfaced) | B |
| `VisuallyHidden` | `@tamagui/visually-hidden` | Renders content for screen readers only, visually hidden | All | Useful for things like an icon-only button's accessible name, or a live-region status update that shouldn't show visually | **ADOPT** (accessibility utility) | C/D |
| `EnsureFlexed` | `tamagui` (core views) | A layout helper that ensures flex sizing resolves correctly in specific nested-flex edge cases | All | Niche; reach for it only if a specific nested-flex bug appears during migration, not proactively | **INVESTIGATE** (reactive use only) | — |
| `Fieldset` | `tamagui` (core views) | A themed `<fieldset>`-style grouping wrapper for forms | Web (semantic `<fieldset>`); native renders as a plain container | Groups of related fields (e.g. "amount" + "currency" as one fieldset) — minor | **ADOPT** (minor use) | E |

## 8. Visual

| Component | Package | Purpose | Platforms | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|---|
| `LinearGradient` | `@tamagui/linear-gradient` | Themed gradient view (wraps `expo-linear-gradient` conceptually, but is Tamagui's own implementation) | All | Spendly already uses **`expo-linear-gradient`** directly (15 files, hero/card gradients) and that stays — adopting Tamagui's `LinearGradient` in parallel would mean two gradient implementations for no benefit. Not adopted. | **SKIP** (redundant with existing `expo-linear-gradient` usage; no dual-library benefit) | — |
| `Spinner` | `@tamagui/spinner` | Themed loading spinner (wraps RN `ActivityIndicator`) | All | Fits `common/LoadingState`'s spinner variant and inline-button loading states | **ADOPT** | C |
| `Square` / `Circle` (`@tamagui/shapes`) | `@tamagui/shapes` | Fixed aspect-ratio square/circle frames | All | Icon-tile backgrounds, avatar frames, status dots | **ADOPT** | C |
| `Separator` | *(listed once, under Base — see §1)* | | | | | |

## 9. Animation system

| Item | Package | Purpose | Spendly use case | Decision | Stage |
|---|---|---|---|---|---|
| `createAnimations` (Reanimated driver) | `@tamagui/animations-reanimated` | Builds the animation config object Tamagui components consume, driven by Reanimated 4 (already installed, 4.5.1) | The driver already wired into `components/ui/tamagui/config.ts` in the Phase 1 POC — this is what makes Sheet drag, Dialog fade, Toast slide-in all run on Reanimated instead of the RN Animated API | **ADOPT** (already in place) | B (done) |
| `createAnimations` (CSS driver) | `@tamagui/animations-css` | Web-only CSS-transition driven animations | Would only matter if chasing marginal web perf; Reanimated already runs correctly on web (confirmed working in the Phase 1 sandbox screenshots) — no reason to run two drivers | **SKIP** (Reanimated driver already covers all platforms) | — |
| `createAnimations` (Motion/Framer driver) | `@tamagui/animations-motion` | Framer-Motion-backed driver (web only; pulls in `framer-motion`, confirmed as a transitive dependency already present from the `@tamagui/config` install) | Same reasoning as the CSS driver — redundant with Reanimated | **SKIP** | — |
| `Animate` / `AnimatePresence` | `@tamagui/animate`, `@tamagui/animate-presence` | Declarative enter/exit animation wrapper, mount/unmount transitions | Candidate for list-item enter/exit (e.g. a transaction row animating in after creation) once a specific screen needs it — not foundational | **INVESTIGATE** | F+ |

## 10. Core / infrastructure (not "components", but load-bearing)

These aren't offered to screens as UI components; they're the system the catalog above is built on. Listed for completeness since Stage A asked for "every available component" — these are the primitives everything else composes from.

| Item | Package | Role |
|---|---|---|
| `createTamagui`, `createTokens`, `createFont` | `@tamagui/core` / `tamagui` | Already used in `components/ui/tamagui/config.ts`/`tokens.ts` (Phase 1 POC, carried over in Story 0) |
| `styled`, `createStyledContext`, `createStyledHOC`, `withStaticProperties` | `@tamagui/core` | How every Tamagui component above is built; Spendly's own `styled()` wrappers (e.g. the sandbox's `SurfaceCard`, `Eyebrow`, `Figure`) use the same pattern |
| `TamaguiProvider`, `Theme` | `@tamagui/core` (re-exported) | Already scoped to Expense only via `SpendlyTamaguiProvider` (Phase 1 POC) |
| `useMedia`, `useTheme`, `useThemeName` | `@tamagui/core` | `useMedia` is Tamagui's responsive-breakpoint hook — **do not replace** `hooks/useResponsiveLayout.ts` with it; that hook owns the #307/#308 responsive work and has its own breakpoint set (compact/medium/expanded) tuned to Spendly's layouts. Tamagui's `$gtSm`-style media props may be used *inside* new Tamagui-built components for fine-grained adjustments, but the page-level breakpoint decision stays with the existing hook. |
| `getToken`, `getSize`, `getSpace`, `getRadius` (`@tamagui/get-token`) | Token lookup helpers used when a component needs a token's raw value (e.g. for a non-Tamagui sibling element) | Used sparingly, where a Tamagui token needs to flow into a plain `StyleSheet` value during the transition period |
| `getIcon`, `getThemedIconSize`, `useGetThemedIcon` (`@tamagui/helpers-tamagui`) | Icon-sizing/coloring helpers Tamagui's own components use internally (e.g. `Button`'s icon slot) | **Not used for Iconoir integration** — Stage B's `components/icons/AppIcon` owns icon sizing/theming directly from Spendly's icon tokens, so there is one source of truth for icon size/stroke, not two. Noted here only because it surfaced during discovery. |
| `FloatingDelayGroup`, `useFloating`, etc. (`@tamagui/floating`) | Floating-UI positioning engine behind Popover/Select/Menu/Tooltip | Internal; no direct Spendly usage |

---

## Summary counts

| Decision | Count | Notes |
|---|---|---|
| ADOPT | 34 | Used as-is (default theme + Spendly tokens) |
| CUSTOMIZE | 5 | Button, Input, Card, Dialog, Sheet — the components Phase 0 identified as the highest-consumer wrappers, needing Spendly-specific prop surfaces preserved |
| COMPOSE | 1 | `Image` (thin wrapper only; `expo-image` stays for real photo use) |
| INVESTIGATE | 4 | ContextMenu (native long-press behaviour), `Animate`/`AnimatePresence` (no screen needs it yet), `EnsureFlexed` (reactive use only), Toast accessibility announcement (needs on-device TalkBack check) |
| SKIP | 6 | `ScrollView` (PageShell owns this), roving-focus/Dismissable (internal to adopted components), headless hooks (styled components cover the need), `LinearGradient` (redundant with `expo-linear-gradient`), CSS/Motion animation drivers (redundant with the Reanimated driver), Burnt/native-system-toast mode (out of scope, not even installed) |

No component was adopted "because Tamagui has it" without a named Spendly use case; the SKIP rows exist specifically to document why breadth was capped rather than maximized for its own sake.
