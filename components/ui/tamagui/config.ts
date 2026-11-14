/**
 * SPENDLY-776 (Phase 2 foundation) — the Spendly Tamagui configuration.
 *
 * Built on `@tamagui/config/v6` (media, shorthands, sizing) with:
 * - tokens from `./tokens` (Spendly space/radius added to v6 scales),
 * - one theme per Spendly palette from `./theme`,
 * - Inter (already loaded by `app/_layout.tsx`) as the body/heading face,
 * - the Reanimated animation driver (Reanimated 4.5 is already installed).
 * No optimizing compiler is used; everything runs at runtime.
 */
import { animations } from "@tamagui/config/animations-reanimated";
import { defaultConfig } from "@tamagui/config/v6";
import { createFont, createTamagui } from "tamagui";

import { spendlyFontFamily } from "./tokens";
import { buildTamaguiThemes } from "./theme";
import { tamaguiTokens } from "./tokens";

const interFace = {
  400: { normal: spendlyFontFamily.regular },
  500: { normal: spendlyFontFamily.medium },
  600: { normal: spendlyFontFamily.semibold },
  700: { normal: spendlyFontFamily.bold },
};

const body = createFont({ ...defaultConfig.fonts.body, family: spendlyFontFamily.regular, face: interFace });
const heading = createFont({ ...defaultConfig.fonts.heading, family: spendlyFontFamily.semibold, face: interFace });

export const spendlyTamaguiConfig = createTamagui({
  ...defaultConfig,
  animations,
  tokens: tamaguiTokens,
  themes: buildTamaguiThemes(),
  fonts: { body, heading },
  settings: {
    ...defaultConfig.settings,
    // Longhands (`padding`, `backgroundColor`) stay legal so Spendly code reads like today's StyleSheet code.
    onlyAllowShorthands: false,
    // Do not let Tamagui write a theme class onto <html>: the web build is shared with
    // Gluestack/NativeWind, which own `html.dark` today.
    addThemeClassName: false,
  },
});

export type SpendlyTamaguiConfig = typeof spendlyTamaguiConfig;

declare module "tamagui" {
  interface TamaguiCustomConfig extends SpendlyTamaguiConfig {}
}

export default spendlyTamaguiConfig;
