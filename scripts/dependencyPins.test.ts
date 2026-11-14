// SPENDLY-776: guards the exact dependency pins this epic requires.
// See docs/ui-modernization/TAMAGUI_COMPATIBILITY_REPORT.md §14 condition 6
// (pin exact Tamagui versions) and the epic's hard constraints (no
// compiler, no v2/beta/canary, exact iconoir-react-native pin).
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));

describe("Tamagui/Iconoir dependency pins", () => {
  it("pins tamagui and @tamagui/config to the exact same version (no ^ or ~ range)", () => {
    expect(pkg.dependencies.tamagui).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies["@tamagui/config"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies.tamagui).toBe(pkg.dependencies["@tamagui/config"]);
  });

  it("pins tamagui to 3.3.3 specifically (the version verified in the Phase 1 POC)", () => {
    // Not "must never upgrade" — an upgrade is a deliberate decision with its
    // own module-graph re-verification (see TAMAGUI_COMPATIBILITY_REPORT.md
    // §13), so this test is expected to be updated, not weakened, if that happens.
    expect(pkg.dependencies.tamagui).toBe("3.3.3");
    expect(pkg.dependencies["@tamagui/config"]).toBe("3.3.3");
  });

  it("pins iconoir-react-native to an exact version", () => {
    expect(pkg.dependencies["iconoir-react-native"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies["iconoir-react-native"]).toBe("7.12.2");
  });

  it("never installs the Tamagui compiler/CLI package (Approach A was rejected — see the compatibility report §3A)", () => {
    expect(pkg.dependencies["@tamagui/cli"]).toBeUndefined();
    expect(pkg.devDependencies?.["@tamagui/cli"]).toBeUndefined();
  });

  it("never installs lucide-react-native's replacement for Expense as a second icon library beyond Iconoir", () => {
    // Both lucide-react-native (Ganesh/Nutrition) and iconoir-react-native
    // (Expense) are expected and correct — this guards against a THIRD
    // icon library being added, which the epic's constraints forbid.
    const iconLibraries = ["lucide-react-native", "iconoir-react-native", "@expo/vector-icons", "react-native-vector-icons"];
    const installed = iconLibraries.filter((lib) => pkg.dependencies[lib]);
    expect(installed.sort()).toEqual(["iconoir-react-native", "lucide-react-native"]);
  });

  it("does not depend on burnt (Tamagui Toast's optional native-system-toast integration, out of scope)", () => {
    expect(pkg.dependencies.burnt).toBeUndefined();
    expect(pkg.devDependencies?.burnt).toBeUndefined();
  });
});
