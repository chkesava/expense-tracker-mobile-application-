// EXPERIMENT (Tamagui POC): the Spendly → Tamagui theme adapter.
import { describe, expect, it } from "vitest";

import {
  buildTamaguiThemes,
  mix,
  tamaguiSchemeFor,
  TAMAGUI_THEME_NAMES,
  toTamaguiTheme,
} from "@/components/ui/tamagui/theme";
import { createTheme, EXPENSE_DARK_PALETTE_NAMES, EXPENSE_LIGHT_PALETTE_NAMES, EXPENSE_PALETTE_NAMES } from "@/theme/tokens";

describe("Tamagui theme adapter", () => {
  const themes = buildTamaguiThemes();

  it("registers every Expense palette plus the base pair", () => {
    expect(TAMAGUI_THEME_NAMES).toHaveLength(EXPENSE_PALETTE_NAMES.length + 2);
    expect(Object.keys(themes)).toHaveLength(12);
  });

  it("nests each palette under its own scheme so Tamagui emits its CSS", () => {
    for (const name of EXPENSE_DARK_PALETTE_NAMES) expect(themes[`dark_${name}`]).toBeDefined();
    for (const name of EXPENSE_LIGHT_PALETTE_NAMES) expect(themes[`light_${name}`]).toBeDefined();
    expect(tamaguiSchemeFor("midnight-emerald")).toBe("dark");
    expect(tamaguiSchemeFor("expense-rose")).toBe("light");
  });

  it("copies palette colours verbatim (no invented colours)", () => {
    for (const name of EXPENSE_PALETTE_NAMES) {
      const c = createTheme(name).colors;
      const t = themes[`${tamaguiSchemeFor(name)}_${name}`];
      expect(t.background).toBe(c.background);
      expect(t.color).toBe(c.foreground);
      expect(t.primary).toBe(c.primary);
      expect(t.card).toBe(c.card);
      expect(t.success).toBe(c.success);
      expect(t.destructive).toBe(c.destructive);
      expect(t["border-color"]).toBe(c.border);
    }
  });

  it("gives every theme the same key set (Tamagui requires matching keys)", () => {
    const keys = Object.keys(themes.dark).sort();
    for (const t of Object.values(themes)) expect(Object.keys(t).sort()).toEqual(keys);
  });

  it("builds a 12-step ramp from background to foreground", () => {
    const c = createTheme("expense-rose").colors;
    const t = toTamaguiTheme(c, false);
    expect(t["color-1"]).toBe(mix(c.background, c.foreground, 0));
    expect(t["color-12"]).toBe(mix(c.background, c.foreground, 1));
  });

  it("mix leaves non-hex colours alone", () => {
    expect(mix("rgba(0, 0, 0, 0.5)", "#ffffff", 0.5)).toBe("rgba(0, 0, 0, 0.5)");
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
  });
});
