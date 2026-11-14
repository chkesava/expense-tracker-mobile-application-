// Usage: node modlist.cjs <exportDir> <outFile>
// Lists every source module in an `expo export --source-maps` output, normalised to repo-relative paths.
const fs = require("fs");
const path = require("path");
const [dir, out] = process.argv.slice(2);
const maps = [];
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".map")) maps.push(p);
  }
})(dir);
const set = new Set();
for (const m of maps) {
  const j = JSON.parse(fs.readFileSync(m, "utf8"));
  for (const s of j.sources || []) {
    let n = s.replace(/\\/g, "/");
    const i = n.indexOf("node_modules/");
    if (i >= 0) n = n.slice(i);
    else n = n.replace(/^.*?\/dev\/expense(-tamagui-poc)?\//i, "");
    set.add(n);
  }
}
const list = [...set].sort();
fs.writeFileSync(out, list.join("\n") + "\n");
console.log(`${maps.length} maps, ${list.length} modules -> ${out}`);
