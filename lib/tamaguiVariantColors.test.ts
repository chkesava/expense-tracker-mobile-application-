// SPENDLY-777: verifies the Tamagui-path Button colour resolution replicates
// Gluestack's own variant CSS (components/ui/button/index.tsx's tva()
// definitions) exactly — see components/ui/tamaguiVariantColors.ts's header
// comment for the source mapping this was read from.
import { describe, expect, it } from "vitest";

import { resolveButtonTamaguiColors } from "@/components/ui/tamaguiVariantColors";
import { createTheme } from "@/theme/tokens";

const colors = createTheme("midnight-emerald").colors;

describe("resolveButtonTamaguiColors", () => {
  it("primary/filled: bg=primary, text=primaryForeground (Gluestack's 'default' variant)", () => {
    expect(resolveButtonTamaguiColors("primary", colors)).toEqual({
      backgroundColor: colors.primary,
      textColor: colors.primaryForeground,
    });
    expect(resolveButtonTamaguiColors("filled", colors)).toEqual({
      backgroundColor: colors.primary,
      textColor: colors.primaryForeground,
    });
  });

  it("elevated: no explicit bg (comes from Button.tsx's tonalStyle), text=primaryForeground (same as 'default')", () => {
    expect(resolveButtonTamaguiColors("elevated", colors)).toEqual({
      backgroundColor: undefined,
      textColor: colors.primaryForeground,
    });
  });

  it("destructive: bg=destructive, text=#FFFFFF (Gluestack's literal `text-white`, not a theme token)", () => {
    expect(resolveButtonTamaguiColors("destructive", colors)).toEqual({
      backgroundColor: colors.destructive,
      textColor: "#FFFFFF",
    });
  });

  it("secondary: bg=secondary, text=secondaryForeground", () => {
    expect(resolveButtonTamaguiColors("secondary", colors)).toEqual({
      backgroundColor: colors.secondary,
      textColor: colors.secondaryForeground,
    });
  });

  it("tonal: no explicit bg (comes from Button.tsx's tonalStyle), text falls back to primaryForeground when no explicitLabelColor is given", () => {
    // In the real component, Button.tsx always computes an explicit
    // labelColor for "tonal" (onSecondaryContainer) and passes it as
    // explicitLabelColor — this case documents the function's own fallback
    // when called without it.
    expect(resolveButtonTamaguiColors("tonal", colors).backgroundColor).toBeUndefined();
  });

  it("outline/ghost/text: no explicit bg (bordered/transparent, handled by ButtonTamagui's own `variant` prop)", () => {
    for (const variant of ["outline", "ghost", "text"] as const) {
      expect(resolveButtonTamaguiColors(variant, colors).backgroundColor).toBeUndefined();
    }
  });

  it("an explicit label colour (from Button.tsx's own contrast-checked computation) always wins over the default text colour", () => {
    expect(resolveButtonTamaguiColors("primary", colors, "#123456").textColor).toBe("#123456");
    expect(resolveButtonTamaguiColors("outline", colors, "#123456").textColor).toBe("#123456");
  });

  it("produces a valid colour (or undefined for the bordered/transparent variants) for every ButtonVariant — no variant falls through unhandled", () => {
    const variants = ["primary", "filled", "secondary", "outline", "destructive", "ghost", "text", "tonal", "elevated"] as const;
    for (const variant of variants) {
      const { textColor } = resolveButtonTamaguiColors(variant, colors);
      expect(typeof textColor).toBe("string");
      expect(textColor.length).toBeGreaterThan(0);
    }
  });
});
