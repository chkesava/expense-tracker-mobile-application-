// SPENDLY-776: maps Spendly's own type scale (theme/tokens.ts `type`,
// titleLarge/Medium/Small, bodyLarge/Medium/Small, labelLarge/Medium/Small —
// the same scale `useTheme().theme.type` already exposes) onto Tamagui's
// font `size`/`lineHeight` maps, as ADDITIONAL named keys alongside
// @tamagui/config/v6's existing numeric ($1.."$10) tokens — nothing from
// the v6 defaults is removed, so a plain `<SizableText size="$5">` keeps
// working exactly as it does out of the box. `<SizableText size="$titleLarge">`
// (or the H1-H6 components, once they're mapped per-use in later stages)
// read Spendly's exact fontSize/lineHeight/fontFamily instead of guessing
// an equivalent numeric token.
//
// No new typography values are introduced: every number here is read from
// `createTheme("light").type`, the same object `theme/ThemeProvider.tsx`'s
// `useTheme()` already returns.
import { createTheme } from "@/theme/tokens";

const type = createTheme("light").type;

export type SpendlyTypeScaleKey =
  | "titleLarge"
  | "titleMedium"
  | "titleSmall"
  | "bodyLarge"
  | "bodyMedium"
  | "bodySmall"
  | "labelLarge"
  | "labelMedium"
  | "labelSmall";

export const spendlyFontSize: Record<SpendlyTypeScaleKey, number> = {
  titleLarge: type.titleLarge.fontSize,
  titleMedium: type.titleMedium.fontSize,
  titleSmall: type.titleSmall.fontSize,
  bodyLarge: type.bodyLarge.fontSize,
  bodyMedium: type.bodyMedium.fontSize,
  bodySmall: type.bodySmall.fontSize,
  labelLarge: type.labelLarge.fontSize,
  labelMedium: type.labelMedium.fontSize,
  labelSmall: type.labelSmall.fontSize,
};

export const spendlyLineHeight: Record<SpendlyTypeScaleKey, number> = {
  titleLarge: type.titleLarge.lineHeight,
  titleMedium: type.titleMedium.lineHeight,
  titleSmall: type.titleSmall.lineHeight,
  bodyLarge: type.bodyLarge.lineHeight,
  bodyMedium: type.bodyMedium.lineHeight,
  bodySmall: type.bodySmall.lineHeight,
  labelLarge: type.labelLarge.lineHeight,
  labelMedium: type.labelMedium.lineHeight,
  labelSmall: type.labelSmall.lineHeight,
};

/**
 * Which Spendly weight (Inter face) each scale step uses, matching
 * `theme/tokens.ts`'s own `typeEntry()` calls (titles and labels are
 * semibold/medium; body is regular) — see theme/tokens.ts's `type` builder.
 */
export const spendlyFontWeightKey: Record<SpendlyTypeScaleKey, "regular" | "medium" | "semibold"> = {
  titleLarge: "semibold",
  titleMedium: "semibold",
  titleSmall: "semibold",
  bodyLarge: "regular",
  bodyMedium: "regular",
  bodySmall: "regular",
  labelLarge: "medium",
  labelMedium: "medium",
  labelSmall: "medium",
};
