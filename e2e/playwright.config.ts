import { defineConfig, devices } from "@playwright/test";

/**
 * Spendly end-to-end suites: Expo web against the Firebase Local Emulator
 * Suite, signed in as the seeded demo user. Never production.
 *
 * Prerequisites (each in its own terminal, from the checkout under test):
 *   npm run emulators:local          # Auth 9099, Firestore 8080, project demo-spendly
 *   npm run emulators:seed           # demo@spendly.test / spendly-demo
 *   npx expo start --web --port 8082 --clear
 * Then, from e2e/:
 *   npm test                         # or: npx playwright test group-loan
 *
 * `E2E_BASE_URL` overrides the Expo URL; `E2E_FIRESTORE_HOST` / `E2E_AUTH_HOST`
 * override the emulator hosts (both must stay local — support/firestore.ts
 * refuses anything else).
 */
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts$/,
  // The suites share one emulator and one demo user; every file creates its
  // own fund so files never interfere, but the dev server is a single Metro
  // bundler, so one worker keeps it honest.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  outputDir: "test-results",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8082",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    viewport: { width: 1280, height: 900 },
    // Expo's dev bundle is slow to serve the first time; the navigation
    // timeout covers a cold Metro build.
    navigationTimeout: 180_000,
    actionTimeout: 20_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
