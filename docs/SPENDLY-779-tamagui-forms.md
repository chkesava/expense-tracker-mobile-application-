# SPENDLY-779: Forms — React Hook Form + Zod integration

**Epic:** [SPENDLY-774](SPENDLY-774-tamagui-design-system.md). **Story branch:** `feature/SPENDLY-779-tamagui-forms`, cut from the epic branch.

## What was built

`react-hook-form` and `@hookform/resolvers` were already installed (no new dependency). The catalog (`docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md`) had already decided `Field`/`Label`/`Form` → **ADOPT, Stage E** — re-read rather than re-derived.

| New file | Purpose |
|---|---|
| `hooks/useZodForm.ts` | Thin wrapper: `useForm` + `zodResolver`, `mode: "onBlur"` default. Schemas stay in `shared/` with their own vitest coverage, unchanged — this hook only wires one to RHF, never validates or writes data itself. |
| `components/ui/form/FormField.tsx` | Binds an RHF `Controller` to Tamagui's `Field` (`Label`/`Description`/`Error` slots, `aria-describedby`/`aria-invalid` wiring built in — exactly Stage E's own "accessible error/helper text, invalid state" requirement, per the catalog's own note not to hand-roll it). Deliberately generic over the control via a render-prop `children`: callers render whichever control they need (`Input`, `Select`, `Switch`, `Checkbox`, `RadioGroup`, `Slider` — all already available from Stage C/D), so this file owns only the label/error/description chrome and the RHF binding, never a specific control's markup. |

This is new, additive infrastructure with no existing consumer yet — same situation as Stage C's Badge/Avatar/etc. and Stage D's Select/Popover/Tooltip/Accordion/Collapsible/Slider/ToggleGroup/Group: nothing forces a particular shape until a real screen adopts it. Stage F (Settings, "ProfileSection's username form moves to RHF + Zod") is the first real consumer, per the plan.

**No write-path change**: `control` is whatever the caller's own `useZodForm()` produced; `FormField` and `useZodForm` only wire existing RHF/Zod machinery into Tamagui's accessible chrome, never computing or persisting anything themselves. Consistent with `CLAUDE.md`'s "keep UI-only work separate from financial logic."

## Verification

- `npx tsc -p tsconfig.json --noEmit`: 0 errors (confirmed twice).
- `npm test`: 674 files / 9314 tests. 5 pre-existing unrelated flaky performance-threshold tests under heavy concurrent load (`readmodelSyncCore.test.ts`, `salary.qa.test.ts` ×2, `feeDetection.test.ts`, `whatIf.qa.test.ts`) — all confirmed passing in isolation, same pattern as every stage so far; none touch the new files.
