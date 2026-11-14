// SPENDLY-775 (Stage A) reproducibility artifact: NOT a production script.
// Builds the ICONOIR_MIGRATION_MATRIX.md table from the verified Phase 0 icon
// table (COMPONENT_MIGRATION_MATRIX.md §B), adding only a "Custom icon?"
// column derived mechanically from match quality (Gap => Yes). Every other
// field is carried over byte-for-byte — no re-derivation, and no invented
// area/grouping data that isn't in the source.
// Usage: node docs/ui-modernization/stage-a-discovery-scripts/build-iconoir-matrix.cjs
// (reads COMPONENT_MIGRATION_MATRIX.md §B directly from its committed path;
// no manual extraction step needed)
const fs = require("fs");
const path = require("path");

const SOURCE_PATH = path.join(__dirname, "..", "COMPONENT_MIGRATION_MATRIX.md");
const OUT_PATH = path.join(__dirname, "..", "ICONOIR_MIGRATION_MATRIX.generated-table.md");

const source = fs.readFileSync(SOURCE_PATH, "utf8");
const tableStart = source.indexOf("| # | Lucide icon | Files | Products |");
if (tableStart === -1) throw new Error("Could not find the icon table header in COMPONENT_MIGRATION_MATRIX.md");
const lines = source
  .slice(tableStart)
  .split(/\r?\n/)
  .filter((l) => l.trim().length > 0 && l.trim().startsWith("|"));
const dataRows = lines.slice(2); // skip header + separator

const header =
  "| # | Lucide icon | Usages (files) | Products | Iconoir equivalent | Match quality | Custom icon required? | Notes |\n" +
  "|---|---|---|---|---|---|---|---|\n";

let out = header;
let gapCount = 0;
let totalFiles = 0;
for (const row of dataRows) {
  const cells = row.split("|").map((c) => c.trim()).filter((_, i, arr) => i > 0 && i < arr.length - 1);
  const [num, icon, files, products, iconoir, match, notes] = cells;
  const custom = match === "Gap" ? "**Yes**" : "No";
  if (match === "Gap") gapCount++;
  totalFiles += parseInt(files, 10) || 0;
  out += `| ${num} | ${icon} | ${files} | ${products} | ${iconoir} | ${match} | ${custom} | ${notes} |\n`;
}

fs.writeFileSync(OUT_PATH, out);
console.log(`Wrote ${dataRows.length} rows (${gapCount} need a custom icon; ${totalFiles} total file-usages) to ${OUT_PATH}`);
