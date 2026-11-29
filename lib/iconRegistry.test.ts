// SPENDLY-776: completeness and import-location guards for the icon system.
//
// Static source analysis, not a module import: registry.ts's deep
// `iconoir-react-native/dist/regular/<Name>.js` imports only resolve under
// Metro's (exports-off) resolution — Vite (vitest's bundler) enforces
// package.json "exports" strictly and cannot load this file at all
// (`Missing "./dist/regular/X.js" specifier`). That's expected and fine:
// this registry is a React Native/Metro artifact, never meant to run under
// Vite or plain Node. These tests instead read the generated file's own
// source text and the registry generator's source of truth.
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(__dirname, "..");
const REGISTRY_PATH = join(REPO_ROOT, "components/icons/registry.ts");
const MATRIX_PATH = join(REPO_ROOT, "docs/ui-modernization/ICONOIR_MIGRATION_MATRIX.md");
const ICONOIR_REGULAR_DIR = join(REPO_ROOT, "node_modules/iconoir-react-native/dist/regular");

function readRegistrySource(): string {
  return readFileSync(REGISTRY_PATH, "utf8");
}

describe("generated icon registry (components/icons/registry.ts)", () => {
  const source = readRegistrySource();

  it("declares exactly 219 IconName entries, matching the verified matrix", () => {
    const iconNameMatch = source.match(/export type IconName =\r?\n([\s\S]+?);\r?\n\r?\n/);
    expect(iconNameMatch).not.toBeNull();
    const names = [...iconNameMatch![1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
    expect(names.length).toBe(219);
    expect(new Set(names).size).toBe(219); // no duplicates
  });

  it("gives every IconName a LUCIDE_REGISTRY entry", () => {
    const block = source.match(/export const LUCIDE_REGISTRY:[^{]+\{([\s\S]+?)\r?\n\};/);
    expect(block).not.toBeNull();
    const entries = [...block![1].matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
    expect(entries.length).toBe(219);
  });

  it("gives every Expense/shared-scope IconName an ICONOIR_REGISTRY entry (Ganesh-only gaps excepted)", () => {
    const block = source.match(/export const ICONOIR_REGISTRY:[^{]+\{([\s\S]+?)\r?\n\};/);
    expect(block).not.toBeNull();
    const entries = [...block![1].matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
    const ganeshOnlyGaps = ["Ticket", "Inbox", "CircleStop", "HandPlatter"];
    expect(entries.length).toBe(219 - ganeshOnlyGaps.length);
    for (const g of ganeshOnlyGaps) expect(entries).not.toContain(g);
  });

  it("every Iconoir deep-import path it writes points to a real file on disk", () => {
    const importPaths = [...source.matchAll(/from "iconoir-react-native\/dist\/regular\/([^"]+)"/g)].map(
      (m) => m[1]
    );
    expect(importPaths.length).toBeGreaterThan(0);
    for (const file of importPaths) {
      expect(existsSync(join(ICONOIR_REGULAR_DIR, file))).toBe(true);
    }
  });

  it("every custom icon it references exists under components/icons/custom/", () => {
    const customRefs = [...source.matchAll(/Custom\.(\w+)/g)].map((m) => m[1]);
    expect(customRefs.length).toBe(16);
    for (const name of customRefs) {
      expect(existsSync(join(REPO_ROOT, "components/icons/custom", `${name}.tsx`))).toBe(true);
    }
  });

  it("matches the committed ICONOIR_MIGRATION_MATRIX.md (same icon count, same Gap count)", () => {
    const matrix = readFileSync(MATRIX_PATH, "utf8");
    const start = matrix.indexOf("| # | Lucide icon | Usages");
    const rows = matrix
      .slice(start)
      .split(/\r?\n/)
      .filter((l) => l.trim().startsWith("|"))
      .slice(2, 2 + 219);
    expect(rows.length).toBe(219);
    const gapRows = rows.filter((r) => r.includes("| Gap |"));
    expect(gapRows.length).toBe(20);
  });
});

describe("icon import-location guards", () => {
  it("imports iconoir-react-native only from components/icons/ (registry.ts and the ambient .d.ts)", () => {
    const offenders = grepRepoForImport("iconoir-react-native", [
      "components/icons/registry.ts",
      "components/icons/iconoirDeepImports.d.ts",
      "lib/iconRegistry.test.ts", // this file's own guard logic references the specifier as a string
      "node_modules",
      ".git",
    ]);
    expect(offenders).toEqual([]);
  });

  it("imports tamagui only from components/ui/** or the documented dev-only sandbox", () => {
    // app/(dev)/tamagui-sandbox.tsx is a deliberate, documented exception
    // (docs/ui-modernization/TAMAGUI_POC_RESULTS.md): it exists specifically
    // to demonstrate raw Tamagui primitives and is never reachable from
    // production navigation, blocked out of Ganesh/Nutrition builds in
    // metro.config.js.
    const offenders = grepRepoForImport('"tamagui"', ["node_modules", ".git", "docs/"]).filter(
      (f) => !f.startsWith("components/ui/") && f !== "app/(dev)/tamagui-sandbox.tsx"
    );
    expect(offenders).toEqual([]);
  });
});

/** Minimal recursive grep over .ts/.tsx source files for a literal import specifier substring. */
function grepRepoForImport(needle: string, excludeSubstrings: string[]): string[] {
  const offenders: string[] = [];
  const SCAN_DIRS = ["app", "components", "lib", "hooks", "providers", "shared", "theme"];
  for (const dir of SCAN_DIRS) {
    walk(join(REPO_ROOT, dir), dir);
  }
  return offenders;

  function walk(absDir: string, relDir: string) {
    let entries: string[];
    try {
      entries = readdirSync(absDir);
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = `${relDir}/${entry}`.replace(/\\/g, "/");
      if (excludeSubstrings.some((s) => rel.includes(s))) continue;
      const abs = join(absDir, entry);
      let isDir: boolean;
      try {
        isDir = statSync(abs).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        walk(abs, rel);
      } else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith(".d.ts")) {
        const text = readFileSync(abs, "utf8");
        const bareNeedle = needle.replace(/"/g, "");
        if (text.includes(`from "${bareNeedle}`) || text.includes(`from '${bareNeedle}`)) {
          offenders.push(rel);
        }
      }
    }
  }
}
