/**
 * SPENDLY-776 (Phase 2, Approach B from the Phase 1 POC / TAMAGUI_COMPATIBILITY_REPORT.md).
 *
 * Tamagui v3 imports ~20 "exports-only" subpaths internally (e.g.
 * `@tamagui/core/theme-update`), which only resolve when Metro's package
 * exports resolution is enabled. This repo keeps `unstable_enablePackageExports`
 * OFF globally (see the comment in metro.config.js) because turning it on for
 * every module re-resolves ~19 unrelated existing dependencies (zod,
 * @tanstack/query-core, @noble/hashes, @gluestack-ui/utils, @radix-ui/*, …) to
 * different files — a regression surface with no corresponding benefit.
 *
 * `isTamaguiSpecifier` narrows that switch to requests for `tamagui` or any
 * `@tamagui/*` package only. Verified in Phase 1: 0 existing modules changed,
 * Firebase's module graph identical, Ganesh/Nutrition bundles unaffected.
 *
 * Exported as pure functions so they can be unit-tested without booting Metro.
 */

/** Matches `tamagui`, `tamagui/foo`, `@tamagui/core`, `@tamagui/core/theme-update`. */
const TAMAGUI_SPECIFIER = /^(tamagui|@tamagui\/[^/]+)(\/|$)/;

/**
 * @param {string} moduleName the bare specifier Metro is trying to resolve
 * @returns {boolean} true if package-exports resolution should be used for this request
 */
function isTamaguiSpecifier(moduleName) {
  return TAMAGUI_SPECIFIER.test(moduleName);
}

/**
 * Wraps an existing Metro `resolveRequest` (or `context.resolveRequest` when
 * none exists yet) so that Tamagui specifiers resolve with package exports on,
 * while every other request keeps the repo's legacy (exports-off) resolution.
 *
 * @param {(context: object, moduleName: string, platform: string|null) => object} [previousResolveRequest]
 */
function withTamaguiResolver(previousResolveRequest) {
  return (context, moduleName, platform) => {
    if (isTamaguiSpecifier(moduleName)) {
      return context.resolveRequest(
        { ...context, unstable_enablePackageExports: true },
        moduleName,
        platform
      );
    }
    if (previousResolveRequest) {
      return previousResolveRequest(context, moduleName, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
  };
}

module.exports = { TAMAGUI_SPECIFIER, isTamaguiSpecifier, withTamaguiResolver };
