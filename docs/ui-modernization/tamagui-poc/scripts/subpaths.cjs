// Scan installed packages' dist JS for bare-specifier SUBPATH imports (pkg/sub) and report which
// can only be resolved through package.json "exports" (no file/dir/shim at the package root).
// Usage: node subpaths.cjs <projectRoot> [pkgPrefixRegex]
const fs = require("fs");
const path = require("path");
const root = process.argv[2];
const scanRe = new RegExp(process.argv[3] || "^(tamagui|@tamagui/)");
const nm = path.join(root, "node_modules");
const pkgs = [];
for (const d of fs.readdirSync(nm)) {
  if (d.startsWith("@")) for (const s of fs.readdirSync(path.join(nm, d))) pkgs.push(`${d}/${s}`);
  else pkgs.push(d);
}
const scanned = pkgs.filter((p) => scanRe.test(p));
const specRe = /(?:require\(|from\s+|import\(\s*)["'](@[^/"']+\/[^/"']+|[^@/"'.][^/"']*)\/([^"']+)["']/g;
const found = new Map();
function walk(dir, pkg) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) { if (f !== "node_modules" && f !== "types" && f !== "src") walk(p, pkg); }
    else if (/\.(c|m)?js$/.test(f)) {
      const t = fs.readFileSync(p, "utf8");
      let m;
      while ((m = specRe.exec(t))) {
        const key = `${m[1]}/${m[2]}`;
        if (!found.has(key)) found.set(key, new Set());
        found.get(key).add(pkg);
      }
    }
  }
}
for (const p of scanned) { const d = path.join(nm, p, "dist"); if (fs.existsSync(d)) walk(d, p); }
const exts = ["", ".js", ".cjs", ".mjs", ".json", ".native.js", ".ios.js", ".android.js", ".web.js"];
const rows = [];
for (const [spec, from] of found) {
  const m = /^(@[^/]+\/[^/]+|[^@/][^/]*)\/(.+)$/.exec(spec);
  if (!m) continue;
  const [_, name, sub] = m;
  const pdir = path.join(nm, name);
  if (!fs.existsSync(pdir)) continue;
  const base = path.join(pdir, sub);
  let legacy = exts.some((e) => fs.existsSync(base + e) && fs.statSync(base + e).isFile());
  if (!legacy && fs.existsSync(base) && fs.statSync(base).isDirectory()) {
    const pj = path.join(base, "package.json");
    legacy = fs.existsSync(pj) || exts.some((e) => fs.existsSync(path.join(base, "index" + e)));
  }
  const pk = JSON.parse(fs.readFileSync(path.join(pdir, "package.json"), "utf8"));
  const inExports = !!(pk.exports && (pk.exports["./" + sub] || Object.keys(pk.exports).some((k) => k.includes("*") && ("./" + sub).startsWith(k.split("*")[0]))));
  rows.push({ spec, legacy, inExports, from: [...from].slice(0, 4).join(",") });
}
const bad = rows.filter((r) => !r.legacy);
console.log(`scanned ${scanned.length} packages; ${rows.length} subpath specifiers; ${bad.length} need exports`);
for (const r of bad.sort((a, b) => a.spec.localeCompare(b.spec))) console.log(`${r.inExports ? "EXPORTS-ONLY" : "MISSING     "}  ${r.spec}   <- ${r.from}`);
