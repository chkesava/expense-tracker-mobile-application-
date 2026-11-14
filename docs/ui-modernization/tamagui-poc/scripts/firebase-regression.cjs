// Firebase regression (web) against the LOCAL EMULATOR only (demo-spendly project).
// Usage: node firebase-regression.cjs <baseUrl> <label> [--sandbox]
// Requires: emulators on 127.0.0.1 (auth 9099, firestore 8080), dev server built with .env.local emulator host.
const path = require("path");
const fs = require("fs");
const { chromium } = require(path.join(process.env.PW_ROOT || "C:/dev/expense-tamagui-poc", "node_modules/playwright"));

const [baseUrl, label] = process.argv.slice(2);
const withSandbox = process.argv.includes("--sandbox");
const OUT = path.join(__dirname, "exp", `run-${label}`);
fs.mkdirSync(OUT, { recursive: true });
const PROFILE = path.join(OUT, "profile");
fs.rmSync(PROFILE, { recursive: true, force: true });
const FS = "http://127.0.0.1:8080/v1/projects/demo-spendly/databases/(default)/documents";
const results = [];
const consoleErrors = [];
const record = (step, ok, detail = "") => {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? "  — " + detail : ""}`);
};

async function categoryCount() {
  const r = await fetch(`${FS}/users/demo-spendly-user/categories?pageSize=300`, { headers: { Authorization: "Bearer owner" } });
  const j = await r.json();
  return (j.documents || []).length;
}

async function launch() {
  const ctx = await chromium.launchPersistentContext(PROFILE, { headless: true, viewport: { width: 1280, height: 900 } });
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${label}] ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => consoleErrors.push(`[${label}] pageerror: ${String(e).slice(0, 300)}`));
  return { ctx, page };
}

async function waitSignedIn(page, timeout) {
  return page.getByText("TEST DATA").first().waitFor({ timeout }).then(() => "in").catch(() => "out");
}
async function waitSignedOut(page, timeout) {
  const a = page.getByPlaceholder("you@example.com"), b = page.getByText("Already have an account?", { exact: false }).first();
  return Promise.race([a.waitFor({ timeout }), b.waitFor({ timeout })]).then(() => "out").catch(() => "in");
}
async function isSignedIn(page, timeout = 120000) {
  // Signed in = the local-test pill or the app shell shows; signed out = the login email field.
  // A fresh profile sees the onboarding carousel first; that is also "signed out".
  const signedIn = page.getByText("TEST DATA").first();
  const loginField = page.getByPlaceholder("you@example.com");
  const onboarding = page.getByText("Already have an account?", { exact: false }).first();
  const winner = await Promise.race([
    signedIn.waitFor({ timeout }).then(() => "in").catch(() => null),
    loginField.waitFor({ timeout }).then(() => "out").catch(() => null),
    onboarding.waitFor({ timeout }).then(() => "out").catch(() => null),
  ]);
  return winner;
}

(async () => {
  const t0 = Date.now();
  let { ctx, page } = await launch();
  // 1. Startup
  const tStart = Date.now();
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 300000 });
  let state = await isSignedIn(page, 300000);
  record("startup reaches login screen", state === "out", `state=${state} in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);

  // 2. Login (Firebase Auth emulator)
  const before = await categoryCount();
  if (!(await page.getByPlaceholder("you@example.com").isVisible().catch(() => false))) {
    await page.getByText("Sign In", { exact: true }).first().click();
  }
  await page.getByPlaceholder("you@example.com").fill("demo@spendly.test");
  await page.getByPlaceholder("••••••••").fill("spendly-demo");
  await page.getByText("Sign in", { exact: true }).first().click();
  state = await waitSignedIn(page, 180000);
  if (state !== "in") await page.screenshot({ path: path.join(OUT, "login-failed.png") });
  record("login with email/password", state === "in", `state=${state}`);

  // 3. Firestore read: seeded account visible on the accounts screen
  await page.goto(`${baseUrl}/ledger`, { waitUntil: "domcontentloaded" });
  const read = await page.getByText("HDFC Savings").first().waitFor({ timeout: 120000 }).then(() => true).catch(() => false);
  record("firestore read (seeded 'HDFC Savings' account renders)", read);
  await page.screenshot({ path: path.join(OUT, "accounts.png") });

  // 4. Firestore write: first sign-in seeds categories through the app's write path
  let after = before;
  for (let i = 0; i < 30 && after === before; i++) { await page.waitForTimeout(2000); after = await categoryCount(); }
  record("firestore write (app created categories on first sign-in)", after > before, `categories ${before} -> ${after}`);

  // 5. Restart: close the browser, reopen same profile -> still signed in (auth persistence)
  await ctx.close();
  ({ ctx, page } = await launch());
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 300000 });
  state = await waitSignedIn(page, 180000);
  record("auth persists across browser restart", state === "in", `state=${state}`);

  // 6. Token: the restored session can still read Firestore (ID token valid/refreshed)
  await page.goto(`${baseUrl}/ledger`, { waitUntil: "domcontentloaded" });
  const read2 = await page.getByText("HDFC Savings").first().waitFor({ timeout: 120000 }).then(() => true).catch(() => false);
  record("restored session reads Firestore", read2);

  // 7. Tamagui sandbox (POC only)
  if (withSandbox) {
    await page.goto(`${baseUrl}/tamagui-sandbox`, { waitUntil: "domcontentloaded" });
    const ok = await page.getByText("Tamagui sandbox").first().waitFor({ timeout: 120000 }).then(() => true).catch(() => false);
    record("tamagui sandbox renders", ok);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, "sandbox-midnight-slate.png"), fullPage: true });
    for (const name of ["Rose Elegance", "Ocean Blue", "Midnight Forest", "Light", "Dark"]) {
      await page.getByText(name, { exact: true }).first().click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(OUT, `sandbox-${name.toLowerCase().replace(/ /g, "-")}.png`), fullPage: true });
    }
    await page.getByText("Midnight Slate", { exact: true }).first().click();
    await page.getByText("Open dialog", { exact: true }).click();
    const dlg = await page.getByText("Delete transaction?").waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
    record("dialog opens", dlg);
    await page.screenshot({ path: path.join(OUT, "sandbox-dialog.png") });
    await page.keyboard.press("Escape");
    const dlgClosed = await page.getByText("Delete transaction?").waitFor({ state: "hidden", timeout: 10000 }).then(() => true).catch(() => false);
    record("dialog closes on Escape (focus/keyboard)", dlgClosed);
    await page.getByText("Open sheet", { exact: true }).click();
    const sh = await page.getByText("Quick add").waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
    record("sheet opens", sh);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, "sandbox-sheet.png") });
    await page.getByText("Save (sample)").click();
    const shClosed = await page.getByText("Quick add").waitFor({ state: "hidden", timeout: 10000 }).then(() => true).catch(() => false);
    record("sheet closes", shClosed);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, "sandbox-phone.png"), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
  }

  // 8. Logout
  await page.goto(`${baseUrl}/settings/profile`, { waitUntil: "domcontentloaded" });
  await page.getByText("Sign out", { exact: true }).first().click({ timeout: 60000 });
  const confirm = page.getByRole("button", { name: "Sign out" });
  if (await confirm.count().then((c) => c > 1).catch(() => false)) await confirm.last().click();
  state = await waitSignedOut(page, 60000);
  record("logout returns to login", state === "out", `state=${state}`);

  // 9. Restart after logout stays signed out
  await ctx.close();
  ({ ctx, page } = await launch());
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 300000 });
  await page.waitForTimeout(8000);
  state = (await page.getByText("TEST DATA").first().isVisible().catch(() => false)) ? "in" : await waitSignedOut(page, 120000);
  record("signed-out state persists across restart", state === "out", `state=${state}`);
  await ctx.close();

  const relevant = consoleErrors.filter((e) => !/NetworkBlockedInTestMode|favicon|Failed to load resource/.test(e));
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ label, results, consoleErrors, seconds: (Date.now() - t0) / 1000 }, null, 2));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)}s; console errors: ${consoleErrors.length} (non-network: ${relevant.length})`);
  relevant.slice(0, 15).forEach((e) => console.log("  " + e));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
