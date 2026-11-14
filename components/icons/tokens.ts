// SPENDLY-776: icon sizing and stroke tokens.
//
// Sizes match the existing theme/tokens.ts IconSizeTokens exactly (sm 16,
// md 20, lg 24, xl 32) plus an `xs` step for the smallest inline glyphs that
// appear across the codebase (12px) — same source of truth, not a
// duplicate scale.
import { createTheme } from "@/theme/tokens";

// `iconSize` isn't exported directly from theme/tokens.ts; every ThemeTokens
// object carries the same values regardless of palette, so any theme's
// output is a valid read-only source (same pattern as
// components/ui/tamagui/tokens.ts's `reference`).
const themeIconSize = createTheme("light").iconSize;

export const ICON_SIZE = {
  xs: 12,
  sm: themeIconSize.sm,
  md: themeIconSize.md,
  lg: themeIconSize.lg,
  xl: themeIconSize.xl,
} as const;

/**
 * Iconoir's own default stroke is 1.5; the app's existing Lucide usage
 * defaults to 2, with explicit values ranging 1.8-2.8 (850 of ~1,287 icon
 * elements rely on the bare default, per the Phase 0 audit). Splitting the
 * difference: regular body icons get 1.75, and the smallest/most
 * information-dense sizes (<=16px, where a 1.5-1.75 stroke under-renders)
 * get a bolder 2.1 so legibility doesn't regress at small sizes on Android.
 */
export const ICON_STROKE = {
  regular: 1.75,
  bold: 2.1,
} as const;

export function defaultStrokeWidthFor(sizePx: number): number {
  return sizePx <= ICON_SIZE.sm ? ICON_STROKE.bold : ICON_STROKE.regular;
}
