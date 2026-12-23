/**
 * Bundle the Netlify functions so `@/` imports and firebase-admin resolve
 * without turning on Firebase Cloud Functions.
 *
 * Generalised from the original single-function script (KAN-36) when KAN-67
 * added a second function. Every function shares the same two constraints, so
 * they share one bundler:
 *
 *   - `@/` is a tsconfig-only path alias, which esbuild needs told about.
 *   - firebase-admin@14 → jwks-rsa@4 → jose@6, and jose 6 is ESM-only while
 *     jwks-rsa still `require()`s it. That crashes Netlify's CJS runtime with
 *     ERR_REQUIRE_ESM *before the handler runs*, so the generated package.json
 *     pins a dual CJS/ESM jose.
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "netlify", "functions-dist");

/** Every function deployed to Netlify. Add new entrypoints here. */
const FUNCTIONS = (module.exports.FUNCTIONS = [
  "ganesh-summary",
  "ganesh-draw",
  "epf-cron",
  "nutrition-ai",
  "delete-account",
  // SPENDLY-522: market quotes, moved here from the legacy site.
  "stock",
  "mutual-funds",
  "crypto",
  // SPENDLY-558: historical OHLCV series for the stock chart.
  "stock-history",
  // SPENDLY-642: indices and market status for the Markets tab.
  "market-overview",
  // SPENDLY-647: NIFTY 500 rows for the stock screener.
  "screener-universe",
  // SPENDLY-656: batched watchlist quotes.
  "stock-quotes",
  // SPENDLY-505: gives a signed-in user the role Supabase's read model needs.
  "readmodel-claims",
  // SPENDLY-583: copies a user's just-saved documents to the read model.
  "readmodel-push",
  // Instant recompute after an FD interest-rate edit, instead of waiting for
  // the next fd-interest-daily run.
  "fd-interest-recompute",
  // Group Loan Phase 3B.1: the trusted backend for the three operations
  // Firestore rules can't accept within budget. Bundled, but refuses every
  // request until GROUP_LOAN_ADVANCE_OPS_ENABLED=true is set on the site —
  // see the function's own module comment.
  "group-loan-advance-ops",
]);
// scripts/netlifyFunctionsBundled.test.ts fails if a function in
// netlify/functions/ is missing here: an unlisted function is never deployed.

if (require.main !== module) return;

fs.mkdirSync(outDir, { recursive: true });

for (const name of FUNCTIONS) {
  const result = spawnSync(
    "npx",
    [
      "--yes",
      "esbuild",
      `netlify/functions/${name}.ts`,
      "--bundle",
      "--platform=node",
      "--format=cjs",
      "--target=node22",
      `--outfile=${path.join("netlify", "functions-dist", `${name}.js`)}`,
      `--alias:@=${root}`,
      "--external:firebase-admin",
    ],
    { cwd: root, stdio: "inherit", shell: process.platform === "win32" }
  );

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

// See the header: without this override the functions die on load, not on call.
const JOSE_CJS = "4.15.9";

fs.writeFileSync(
  path.join(outDir, "package.json"),
  `${JSON.stringify(
    {
      name: "spendly-netlify-fns",
      private: true,
      dependencies: { "firebase-admin": "14.2.0" },
      overrides: { jose: JOSE_CJS, "jwks-rsa": { jose: JOSE_CJS } },
    },
    null,
    2
  )}\n`
);
