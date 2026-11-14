/**
 * SPENDLY-776 (Phase 2 foundation) — Spendly design tokens expressed as Tamagui tokens.
 *
 * Read-only adapter: every value comes from `theme/tokens.ts` (`createTheme`,
 * `space`). Nothing here defines a new colour, spacing or radius, so Spendly's
 * token file stays the single source of truth.
 *
 * Tamagui's v6 base tokens (Tailwind-style numeric keys `$1`, `$4`, …) are kept
 * because the built-in components (Button, Input, Sheet…) size themselves with
 * them; Spendly's named steps are added alongside (`$xs`…`$xxl`, `$sheet`).
 */
import { tokens as v6Tokens } from "@tamagui/config/v6";
import { createTokens } from "tamagui";

import { createTheme, space as spendlySpace } from "@/theme/tokens";

const reference = createTheme("light");

export const spendlyRadius = reference.radius;
export const spendlyFontFamily = reference.fontFamily;
export const spendlyType = reference.type;
export const spendlyElevation = reference.elevation;

export const tamaguiTokens = createTokens({
  ...v6Tokens,
  space: { ...v6Tokens.space, ...spendlySpace },
  size: { ...v6Tokens.size, ...spendlySpace },
  radius: {
    ...v6Tokens.radius,
    sm: spendlyRadius.sm,
    md: spendlyRadius.md,
    lg: spendlyRadius.lg,
    xl: spendlyRadius.xl,
    sheet: spendlyRadius.sheet,
    full: spendlyRadius.full,
  },
});
