// Cold-start timing of two production web exports (SPA fallback server), N runs each, fresh browser profile per run.
// Usage: node startup.cjs <dirA> <dirB> [runs]
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("C:/dev/expense-tamagui-poc/node_modules/playwright");
const [dirA, dirB, runsArg] = process.argv.slice(2);
const runs = +runsArg || 7;
const types = { ".js": "application/javascript", ".html": "text/html", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".ttf": "font/ttf", ".webp": "image/webp", ".svg": "image/svg+xml" };
function serve(dir, port) {
  return new Promise((res) => {
    const s = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      let f = path.join(dir, p);
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, "index.html");
      rsp.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(rsp);
    }).listen(port, () => res(s));
  });
}
async function measure(url) {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const t0 = Date.now();
  await p.goto(url, { waitUntil: "domcontentloaded" });
  await Promise.race([
    p.getByPlaceholder("you@example.com").waitFor({ timeout: 60000 }),
    p.getByText("Already have an account?", { exact: false }).first().waitFor({ timeout: 60000 }),
  ]);
  const ms = Date.now() - t0;
  const heap = await p.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
  await b.close();
  return { ms, heap };
}
(async () => {
  const a = await serve(dirA, 5501), b = await serve(dirB, 5502);
  const res = { A: [], B: [] };
  for (let i = 0; i < runs; i++) {
    res.A.push(await measure("http://localhost:5501/"));
    res.B.push(await measure("http://localhost:5502/"));
  }
  const med = (xs) => xs.map((x) => x.ms).sort((x, y) => x - y)[Math.floor(xs.length / 2)];
  const heap = (xs) => Math.round(xs.map((x) => x.heap).sort((x, y) => x - y)[Math.floor(xs.length / 2)] / 1024 / 1024);
  console.log(`A (${dirA.split(/[\\/]/).pop()}): median ${med(res.A)} ms, runs ${res.A.map((x) => x.ms).join(",")}, heap ~${heap(res.A)} MB`);
  console.log(`B (${dirB.split(/[\\/]/).pop()}): median ${med(res.B)} ms, runs ${res.B.map((x) => x.ms).join(",")}, heap ~${heap(res.B)} MB`);
  a.close(); b.close();
})();
