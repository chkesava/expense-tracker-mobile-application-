// SPENDLY-776: fast, fixture-based tests of the module-graph diff logic.
// No Metro export is run here — that would take minutes per product and
// doesn't belong in the fast `npm test` suite. The real verification
// (actually running `expo export --source-maps` for Ganesh and Nutrition
// and feeding the output into scripts/module-graph/check-module-graph.js)
// is a separate, slower step — see that script's own header and
// docs/SPENDLY-776-tamagui-foundation.md for the results of running it
// against this story's actual changes.
import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { diffSources, assertUntouchedProduct, isTamaguiSource, isIconoirSource } = require("./module-graph/diff.cjs");

describe("isTamaguiSource / isIconoirSource", () => {
  it("matches tamagui and @tamagui/* under node_modules", () => {
    expect(isTamaguiSource("/node_modules/tamagui/dist/index.js")).toBe(true);
    expect(isTamaguiSource("/node_modules/@tamagui/core/dist/index.js")).toBe(true);
    expect(isTamaguiSource("/node_modules/react-native/index.js")).toBe(false);
    expect(isTamaguiSource("/components/ui/tamagui/config.ts")).toBe(false); // app code, not the library
  });

  it("matches iconoir-react-native under node_modules", () => {
    expect(isIconoirSource("/node_modules/iconoir-react-native/dist/regular/Wallet.js")).toBe(true);
    expect(isIconoirSource("/components/icons/registry.ts")).toBe(false);
  });
});

describe("diffSources", () => {
  it("reports nothing added or removed for identical lists", () => {
    const sources = ["/a.js", "/b.js", "/node_modules/lucide-react-native/x.js"];
    const result = diffSources(sources, [...sources]);
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([]);
  });

  it("separates Tamagui/Iconoir additions from everything else", () => {
    const base = ["/a.js"];
    const current = ["/a.js", "/node_modules/tamagui/x.js", "/node_modules/iconoir-react-native/y.js", "/b.js"];
    const result = diffSources(base, current);
    expect(result.added.sort()).toEqual(
      ["/b.js", "/node_modules/iconoir-react-native/y.js", "/node_modules/tamagui/x.js"].sort()
    );
    expect(result.addedNonTamaguiIconoir).toEqual(["/b.js"]);
    expect(result.addedTamagui).toEqual(["/node_modules/tamagui/x.js"]);
    expect(result.addedIconoir).toEqual(["/node_modules/iconoir-react-native/y.js"]);
  });

  it("reports removed modules", () => {
    const base = ["/a.js", "/b.js"];
    const current = ["/a.js"];
    expect(diffSources(base, current).removed).toEqual(["/b.js"]);
  });
});

describe("assertUntouchedProduct (the actual Ganesh/Nutrition guard)", () => {
  it("passes for an unchanged module set", () => {
    const sources = ["/a.js", "/b.js"];
    expect(assertUntouchedProduct("ganesh", sources, [...sources])).toEqual([]);
  });

  it("fails if ANY module is added, even a non-Tamagui one — Ganesh/Nutrition must be byte-for-byte unchanged", () => {
    const problems = assertUntouchedProduct("ganesh", ["/a.js"], ["/a.js", "/new.js"]);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toMatch(/newly added/);
  });

  it("fails loudly if Tamagui leaks into a product that must never see it", () => {
    const problems = assertUntouchedProduct(
      "nutrition",
      ["/a.js"],
      ["/a.js", "/node_modules/tamagui/x.js"]
    );
    expect(problems.some((p) => p.includes("Tamagui leaked in"))).toBe(true);
  });

  it("fails loudly if Iconoir leaks into a product that must never see it", () => {
    const problems = assertUntouchedProduct(
      "ganesh",
      ["/a.js"],
      ["/a.js", "/node_modules/iconoir-react-native/y.js"]
    );
    expect(problems.some((p) => p.includes("Iconoir leaked in"))).toBe(true);
  });

  it("fails if a module is removed", () => {
    const problems = assertUntouchedProduct("nutrition", ["/a.js", "/b.js"], ["/a.js"]);
    expect(problems.some((p) => p.includes("removed"))).toBe(true);
  });
});
