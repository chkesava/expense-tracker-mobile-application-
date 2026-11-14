/**
 * SPENDLY-776: unit tests for the scoped Metro resolver predicate
 * (scripts/metro/tamaguiResolver.js). Verified against real Metro in
 * Story 0 (`npx expo export`): Expense web/android bundles resolve Tamagui
 * and contain Tamagui modules; Ganesh/Nutrition bundles contain zero.
 */
import { describe, expect, it } from "vitest";

// Plain JS module (not under tsconfig's `scripts/**` exclude is irrelevant to
// vitest, which has its own module resolution).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { isTamaguiSpecifier, withTamaguiResolver } = require("./metro/tamaguiResolver");

describe("isTamaguiSpecifier", () => {
  it.each([
    ["tamagui", true],
    ["tamagui/provider", true],
    ["@tamagui/core", true],
    ["@tamagui/core/theme-update", true],
    ["@tamagui/config/v6", true],
    ["@tamagui/config/animations-reanimated", true],
  ])("matches Tamagui specifier %s", (spec, expected) => {
    expect(isTamaguiSpecifier(spec)).toBe(expected);
  });

  it.each([
    ["react-native", false],
    ["react-native-reanimated", false],
    ["@react-native/normalize-color", false],
    ["@react-native-firebase/auth", false],
    ["firebase/auth", false],
    ["zod", false],
    ["@tanstack/react-query", false],
    // Must not false-positive on names that merely start with "tamagui" or "@tamagui".
    ["tamaguiXYZ", false],
    ["tamagui-something", false],
    ["@tamaguiish/thing", false],
    ["@tamagui-fork/core", false],
  ])("does not match non-Tamagui specifier %s", (spec, expected) => {
    expect(isTamaguiSpecifier(spec)).toBe(expected);
  });
});

describe("withTamaguiResolver", () => {
  function fakeContext() {
    const calls: Array<{ context: unknown; moduleName: string; platform: string | null }> = [];
    const context = {
      resolveRequest: (ctx: unknown, moduleName: string, platform: string | null) => {
        calls.push({ context: ctx, moduleName, platform });
        return { type: "sourceFile", filePath: `/resolved/${moduleName}` };
      },
    };
    return { context, calls };
  }

  it("enables package exports only for the Tamagui resolution call", () => {
    const { context, calls } = fakeContext();
    const resolve = withTamaguiResolver();
    resolve(context, "@tamagui/core/theme-update", "android");
    expect(calls).toHaveLength(1);
    expect((calls[0].context as any).unstable_enablePackageExports).toBe(true);
  });

  it("falls back to the previous resolver for non-Tamagui specifiers", () => {
    const { context } = fakeContext();
    let previousCalled: [unknown, string, string | null] | null = null;
    const previous = (ctx: unknown, moduleName: string, platform: string | null) => {
      previousCalled = [ctx, moduleName, platform];
      return { type: "sourceFile", filePath: "/legacy/path" };
    };
    const resolve = withTamaguiResolver(previous);
    const result = resolve(context, "firebase/auth", "web");
    expect(previousCalled).toEqual([context, "firebase/auth", "web"]);
    expect(result).toEqual({ type: "sourceFile", filePath: "/legacy/path" });
  });

  it("falls back to context.resolveRequest when no previous resolver exists", () => {
    const { context, calls } = fakeContext();
    const resolve = withTamaguiResolver();
    const result = resolve(context, "react-native-svg", "ios");
    expect(calls).toHaveLength(1);
    expect(calls[0].moduleName).toBe("react-native-svg");
    // No unstable_enablePackageExports override for non-Tamagui requests.
    expect((calls[0].context as any).unstable_enablePackageExports).toBeUndefined();
    expect(result).toEqual({ type: "sourceFile", filePath: "/resolved/react-native-svg" });
  });

  it("passes the platform through unchanged", () => {
    const { context, calls } = fakeContext();
    const resolve = withTamaguiResolver();
    resolve(context, "tamagui", "web");
    expect(calls[0].platform).toBe("web");
  });
});
