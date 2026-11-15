// SPENDLY-776: pure module-graph diffing logic, used by both
// check-module-graph.js (the real CLI, run against actual `expo export
// --source-maps` output) and moduleGraphGuard.test.ts (fast, fixture-based
// unit tests — no Metro export needed to test the comparison logic itself).

/** Extracts the sources array from a parsed Metro/Hermes source map JSON object. */
function sourcesFromSourceMap(sourceMapJson) {
  return (sourceMapJson.sources || []).map((s) => s.replace(/\\/g, "/"));
}

/** True if a source path belongs to node_modules/tamagui or node_modules/@tamagui/*. */
function isTamaguiSource(source) {
  return /node_modules\/(tamagui|@tamagui\/[^/]+)\//.test(source);
}

/** True if a source path belongs to node_modules/iconoir-react-native. */
function isIconoirSource(source) {
  return /node_modules\/iconoir-react-native\//.test(source);
}

/**
 * Diffs two source lists, separating Tamagui/Iconoir modules (expected to
 * appear only in Expense exports) from everything else (expected to be
 * byte-identical between a baseline and a new export, for Ganesh and
 * Nutrition specifically).
 */
function diffSources(baselineSources, currentSources) {
  const baseSet = new Set(baselineSources);
  const currentSet = new Set(currentSources);
  const added = currentSources.filter((s) => !baseSet.has(s));
  const removed = baselineSources.filter((s) => !currentSet.has(s));
  const addedNonTamaguiIconoir = added.filter((s) => !isTamaguiSource(s) && !isIconoirSource(s));
  const addedTamagui = added.filter(isTamaguiSource);
  const addedIconoir = added.filter(isIconoirSource);
  return { added, removed, addedNonTamaguiIconoir, addedTamagui, addedIconoir };
}

/**
 * The actual guard: for a product that must stay untouched by this epic
 * (Ganesh, Nutrition), NOTHING may be added or removed — not even a
 * Tamagui/Iconoir module, since those products must never reach either
 * library at all.
 */
function assertUntouchedProduct(productName, baselineSources, currentSources) {
  const { added, removed } = diffSources(baselineSources, currentSources);
  const problems = [];
  if (added.length) problems.push(`${productName}: ${added.length} module(s) newly added: ${added.slice(0, 10).join(", ")}${added.length > 10 ? "…" : ""}`);
  if (removed.length) problems.push(`${productName}: ${removed.length} module(s) removed: ${removed.slice(0, 10).join(", ")}${removed.length > 10 ? "…" : ""}`);
  const tamaguiLeak = currentSources.filter(isTamaguiSource);
  const iconoirLeak = currentSources.filter(isIconoirSource);
  if (tamaguiLeak.length) problems.push(`${productName}: Tamagui leaked in (${tamaguiLeak.length} modules) — it must never reach this product`);
  if (iconoirLeak.length) problems.push(`${productName}: Iconoir leaked in (${iconoirLeak.length} modules) — it must never reach this product`);
  return problems;
}

module.exports = { sourcesFromSourceMap, isTamaguiSource, isIconoirSource, diffSources, assertUntouchedProduct };
