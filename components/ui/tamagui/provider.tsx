/**
 * SPENDLY-776 (Phase 2 foundation) — scoped Tamagui provider.
 *
 * Mounted around a subtree only (the dev sandbox today; the Expense shell
 * later). It is never placed in `app/_layout.tsx`, so Ganesh Seva, Nutrition
 * and the global Gluestack provider are untouched.
 *
 * By default it follows the active Spendly theme from `useTheme()`, so a
 * subtree under `ThemeOverride` (the Expense shell) gets the Expense palette.
 * The scheme (light/dark) is the Tamagui base theme; the palette is applied
 * as its sub-theme (see `buildTamaguiThemes`).
 */
import type { ReactNode } from "react";
import { TamaguiProvider, Theme } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";
import type { ThemeName } from "@/theme/tokens";

import { spendlyTamaguiConfig } from "./config";
import { tamaguiSchemeFor } from "./theme";

export function SpendlyTamaguiProvider({
  themeName,
  children,
}: {
  /** Force a palette (the sandbox's switcher); otherwise follow `useTheme()`. */
  themeName?: ThemeName;
  children: ReactNode;
}) {
  const { themeName: active } = useTheme();
  const name = themeName ?? active;
  const scheme = tamaguiSchemeFor(name);
  const isBase = name === "light" || name === "dark";
  return (
    <TamaguiProvider config={spendlyTamaguiConfig} defaultTheme={scheme}>
      <Theme name={scheme}>{isBase ? children : <Theme name={name}>{children}</Theme>}</Theme>
    </TamaguiProvider>
  );
}
