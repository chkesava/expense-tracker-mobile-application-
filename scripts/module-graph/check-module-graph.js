#!/usr/bin/env node
// SPENDLY-776: the real module-graph guard, run against actual Metro output.
//
// Not part of `npm test` (a full `expo export --source-maps` per product
// takes minutes — too slow for the fast suite; scripts/moduleGraphGuard.test.ts
// unit-tests this script's diff logic instead, with fixtures).
//
// Usage:
//   node scripts/module-graph/check-module-graph.js --capture <product> <sourceMapPath>
//     Saves <sourceMapPath>'s module list as the committed baseline for <product>.
//   node scripts/module-graph/check-module-graph.js --check <product> <sourceMapPath>
//     Compares <sourceMapPath> against the committed baseline for <product> and
//     exits non-zero (with a report) if anything changed.
//
// Typical flow (see docs/SPENDLY-776-tamagui-foundation.md for this story's
// actual run):
//   EXPO_PUBLIC_PRODUCT=ganesh npx expo export --platform web --source-maps \
//     --clear --output-dir /tmp/ganesh-web
//   node scripts/module-graph/check-module-graph.js --check ganesh \
//     /tmp/ganesh-web/_expo/static/js/web/entry-*.hbc.map
const fs = require("fs");
const path = require("path");
const { sourcesFromSourceMap, assertUntouchedProduct } = require("./diff.cjs");

const BASELINE_DIR = path.join(__dirname, "baselines");

function findSourceMap(inputPath) {
  if (fs.existsSync(inputPath) && fs.statSync(inputPath).isFile()) return inputPath;
  // Allow passing a glob-like prefix or an export root; find the first .map under it.
  const dir = fs.existsSync(inputPath) && fs.statSync(inputPath).isDirectory() ? inputPath : path.dirname(inputPath);
  let found = null;
  (function walk(d) {
    if (found) return;
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".map")) found = p;
      if (found) return;
    }
  })(dir);
  if (!found) throw new Error(`No .map file found under ${inputPath}`);
  return found;
}

function loadSources(sourceMapPath) {
  const resolved = findSourceMap(sourceMapPath);
  const json = JSON.parse(fs.readFileSync(resolved, "utf8"));
  return sourcesFromSourceMap(json);
}

function main() {
  const [mode, product, sourceMapArg] = process.argv.slice(2);
  if (!["--capture", "--check"].includes(mode) || !product || !sourceMapArg) {
    console.error(__filename.replace(process.cwd(), ".") + " requires: --capture|--check <product> <sourceMapPath>");
    process.exit(2);
  }

  const baselinePath = path.join(BASELINE_DIR, `${product}.json`);
  const sources = loadSources(sourceMapArg);

  if (mode === "--capture") {
    fs.mkdirSync(BASELINE_DIR, { recursive: true });
    fs.writeFileSync(baselinePath, JSON.stringify(sources.sort(), null, 1) + "\n");
    console.log(`Captured ${sources.length} modules as the ${product} baseline (${baselinePath}).`);
    return;
  }

  if (!fs.existsSync(baselinePath)) {
    console.error(`No baseline for "${product}" at ${baselinePath}. Run --capture first.`);
    process.exit(2);
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  const problems = assertUntouchedProduct(product, baseline, sources);
  if (problems.length) {
    console.error(`FAIL: ${product}'s module graph changed:\n` + problems.map((p) => `  - ${p}`).join("\n"));
    process.exit(1);
  }
  console.log(`PASS: ${product}'s module graph is unchanged (${sources.length} modules).`);
}

main();
