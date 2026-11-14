/**
 * SPENDLY-776 (Phase 2 foundation) — maps Spendly palettes onto Tamagui themes.
 *
 * Every Tamagui theme is generated from `createTheme(name)` in
 * `theme/tokens.ts`, the same function `useTheme()` uses, so all 10 Expense
 * palettes (and the base light/dark themes) render with their real colours.
 * No palette definition is copied or changed.
 *
 * Keys follow the Tamagui v3 (`@tamagui/config/v6`) kebab-case schema so the
 * built-in components work unmodified; Spendly's semantic roles are added as
 * extra keys (`$primary`, `$success`, `$card`, …) for Spendly components.
 */
import {
  createTheme,
  EXPENSE_PALETTE_NAMES,
  themeUsesDarkPalette,
  type ColorTokens,
  type ThemeName,
} from "@/theme/tokens";

/** Themes this registers: the 10 Expense palettes plus the base pair. */
export const TAMAGUI_THEME_NAMES: ThemeName[] = ["light", "dark", ...EXPENSE_PALETTE_NAMES];

function parseHex(color: string): [number, number, number] | null {
  if (!color.startsWith("#")) return null;
  const hex = color.slice(1);
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex.slice(0, 6);
  const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return rgb.some((n) => Number.isNaN(n)) ? null : (rgb as [number, number, number]);
}

/** Linear mix of two hex colours (t = 0 → a, 1 → b). Non-hex input returns `a`. */
export function mix(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  const out = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function alpha(color: string, a: number): string {
  const c = parseHex(color);
  return c ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})` : color;
}

type ColorRampKeys = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
type ShadowKeys = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * Builds the 12-entry `color-1`..`color-12` neutral-ramp record from exactly
 * 12 colours, with every key declared explicitly (unlike `Object.fromEntries`,
 * which widens to an untyped index signature and drops each key from the
 * inferred return type).
 */
function colorRampRecord(ramp: readonly [string, string, string, string, string, string, string, string, string, string, string, string]): Record<`color-${ColorRampKeys}`, string> {
  const out = {} as Record<`color-${ColorRampKeys}`, string>;
  ramp.forEach((value, i) => {
    out[`color-${i + 1}` as `color-${ColorRampKeys}`] = value;
  });
  return out;
}

/** Builds the 7-entry `shadow-1`..`shadow-7` elevation record. */
function shadowRecord(shadows: readonly [string, string, string, string, string, string, string]): Record<`shadow-${ShadowKeys}`, string> {
  const out = {} as Record<`shadow-${ShadowKeys}`, string>;
  shadows.forEach((value, i) => {
    out[`shadow-${i + 1}` as `shadow-${ShadowKeys}`] = value;
  });
  return out;
}

/** Spendly's additions to Tamagui's theme shape: the full merged key set. */
export type SpendlyTamaguiTheme = Record<`color-${ColorRampKeys}`, string> &
  Record<`shadow-${ShadowKeys}`, string> & {
    background: string;
    "background-hover": string;
    "background-press": string;
    "background-focus": string;
    "background-active": string;
    "border-color": string;
    "border-color-hover": string;
    "border-color-press": string;
    "border-color-focus": string;
    color: string;
    "color-hover": string;
    "color-press": string;
    "color-focus": string;
    "placeholder-color": string;
    "outline-color": string;
    "shadow-color": string;
    "accent-background": string;
    "accent-color": string;
    // Spendly semantic roles (camelCase → kebab-case to match the v3 schema).
    card: string;
    "card-foreground": string;
    primary: string;
    "primary-foreground": string;
    "primary-container": string;
    "on-primary-container": string;
    secondary: string;
    "secondary-foreground": string;
    muted: string;
    "muted-foreground": string;
    accent: string;
    tint: string;
    success: string;
    "success-foreground": string;
    destructive: string;
    "destructive-foreground": string;
    warning: string;
    "warning-foreground": string;
    info: string;
    "info-foreground": string;
    outline: string;
    "outline-variant": string;
    "surface-variant": string;
    "on-surface-variant": string;
  };

/** Converts one Spendly colour set to a Tamagui v3 theme object. */
export function toTamaguiTheme(colors: ColorTokens, isDark: boolean): SpendlyTamaguiTheme {
  const bg = colors.background;
  const fg = colors.foreground;
  // 12-step neutral ramp from the palette's own background → foreground.
  const rampStops = [0, 0.04, 0.08, 0.12, 0.17, 0.24, 0.33, 0.45, 0.58, 0.7, 0.82, 1] as const;
  const ramp = rampStops.map((t) => mix(bg, fg, t)) as [
    string, string, string, string, string, string, string, string, string, string, string, string,
  ];
  const shadowBase = isDark ? "#000000" : "#0F172A";
  const shadowAlphas = [0.04, 0.06, 0.08, 0.12, 0.16, 0.2, 0.28] as const;
  const shadows = shadowAlphas.map((a) => alpha(shadowBase, a)) as [string, string, string, string, string, string, string];
  return {
    ...colorRampRecord(ramp),
    background: bg,
    "background-hover": ramp[1],
    "background-press": ramp[2],
    "background-focus": ramp[2],
    "background-active": ramp[2],
    "border-color": colors.border,
    "border-color-hover": colors.outline,
    "border-color-press": colors.outline,
    "border-color-focus": colors.primary,
    color: fg,
    "color-hover": fg,
    "color-press": fg,
    "color-focus": fg,
    "placeholder-color": colors.mutedForeground,
    "outline-color": alpha(colors.primary, 0.45),
    "shadow-color": alpha(shadowBase, isDark ? 0.4 : 0.08),
    "accent-background": colors.accent,
    "accent-color": colors.accentForeground,
    ...shadowRecord(shadows),
    // Spendly semantic roles (camelCase → kebab-case to match the v3 schema).
    card: colors.card,
    "card-foreground": colors.cardForeground,
    primary: colors.primary,
    "primary-foreground": colors.primaryForeground,
    "primary-container": colors.primaryContainer,
    "on-primary-container": colors.onPrimaryContainer,
    secondary: colors.secondary,
    "secondary-foreground": colors.secondaryForeground,
    muted: colors.muted,
    "muted-foreground": colors.mutedForeground,
    accent: colors.accent,
    tint: colors.tint,
    success: colors.success,
    "success-foreground": colors.successForeground,
    destructive: colors.destructive,
    "destructive-foreground": colors.destructiveForeground,
    warning: colors.warning,
    "warning-foreground": colors.warningForeground,
    info: colors.info,
    "info-foreground": colors.infoForeground,
    outline: colors.outline,
    "outline-variant": colors.outlineVariant,
    "surface-variant": colors.surfaceVariant,
    "on-surface-variant": colors.onSurfaceVariant,
  };
}

/**
 * Tamagui only builds theme CSS along its scheme hierarchy: base `light`/`dark`
 * plus sub-themes named `<scheme>_<name>`. Each Expense palette is therefore
 * registered under its own scheme (`dark_midnight-emerald`, `light_expense-rose`),
 * and `<Theme name="midnight-emerald">` inside the `dark` scheme resolves to it.
 */
export function tamaguiSchemeFor(name: ThemeName): "light" | "dark" {
  return themeUsesDarkPalette(name) ? "dark" : "light";
}

export function buildTamaguiThemes(): Record<string, SpendlyTamaguiTheme> {
  const themes: Record<string, SpendlyTamaguiTheme> = {};
  for (const name of TAMAGUI_THEME_NAMES) {
    const scheme = tamaguiSchemeFor(name);
    const key = name === "light" || name === "dark" ? name : `${scheme}_${name}`;
    themes[key] = toTamaguiTheme(createTheme(name).colors, scheme === "dark");
  }
  return themes;
}
