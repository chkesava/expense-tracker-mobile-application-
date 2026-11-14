// SPENDLY-775 (Stage A) reproducibility artifact: NOT a production script.
// Kept alongside the docs it generated (not under scripts/) so
// TAMAGUI_FULL_COMPONENT_CATALOG.md can be re-verified against a future
// Tamagui version without re-deriving it by hand. Run from the repo root:
//   node docs/ui-modernization/stage-a-discovery-scripts/dump-tamagui-exports.cjs
//
// Extracts top-level named export identifiers from each installed
// @tamagui/* package's main .d.ts barrel, by walking `export * from` chains
// and `export { A, B, type C }` declarations.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..", "..", "node_modules", "@tamagui");
const seen = new Set();
const results = {}; // pkg -> Set of value-level export names (types excluded)

function pkgMainDts(pkg) {
  const pkgJsonPath = path.join(ROOT, pkg, "package.json");
  if (!fs.existsSync(pkgJsonPath)) return null;
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
  let typesField = pkgJson.types || pkgJson.typings;
  if (!typesField && pkgJson.exports && pkgJson.exports["."] && pkgJson.exports["."].types) {
    typesField = pkgJson.exports["."].types;
  }
  if (!typesField) typesField = "types/index.d.ts";
  const p = path.join(ROOT, pkg, typesField);
  return fs.existsSync(p) ? p : null;
}

function extractNamedExports(filePath, pkg, visited = new Set()) {
  if (visited.has(filePath)) return;
  visited.add(filePath);
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  const dir = path.dirname(filePath);

  // export * from './X.js'  (relative) -> follow
  for (const m of text.matchAll(/export \* from ['"](\.[^'"]+)['"]/g)) {
    const rel = m[1].replace(/\.js$/, ".d.ts");
    extractNamedExports(path.join(dir, rel), pkg, visited);
  }
  // export * from '@tamagui/other'  -> record as a cross-package dependency only
  for (const m of text.matchAll(/export \* from ['"](@tamagui\/[^'"]+)['"]/g)) {
    const dep = m[1].replace("@tamagui/", "");
    if (!results[pkg]) results[pkg] = new Set();
    results[pkg].add(`[re-exports all of @tamagui/${dep}]`);
  }
  // export { A, B, type C, ... } from '...'  -- capture only value exports (skip `type X`)
  for (const m of text.matchAll(/export\s*\{([^}]+)\}\s*(?:from\s*['"][^'"]+['"])?/g)) {
    const names = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => !s.startsWith("type "))
      .map((s) => s.split(" as ")[0].trim());
    if (!results[pkg]) results[pkg] = new Set();
    names.forEach((n) => results[pkg].add(n));
  }
  // export declare const X / function X / class X
  for (const m of text.matchAll(/export declare (?:const|function|class) (\w+)/g)) {
    if (!results[pkg]) results[pkg] = new Set();
    results[pkg].add(m[1]);
  }
}

const pkgs = fs.readdirSync(ROOT).filter((p) => fs.statSync(path.join(ROOT, p)).isDirectory());
for (const pkg of pkgs) {
  const main = pkgMainDts(pkg);
  if (main) extractNamedExports(main, pkg);
}

const out = {};
for (const pkg of Object.keys(results).sort()) {
  out[pkg] = [...results[pkg]].sort();
}
console.log(JSON.stringify(out, null, 1));
