# Spendly end-to-end suites (Playwright)

Browser tests for Expo web against the **Firebase Local Emulator Suite** with the seeded demo user. They never touch production: `signIn()` refuses to continue unless the app shows the **TEST DATA** pill, and the Firestore assertion helper only accepts a local emulator host.

## One-time setup

```sh
cd e2e
npm install            # @playwright/test into e2e/node_modules (isolated from the app's node_modules)
npx playwright install chromium   # only if the browser isn't cached yet
```

## Running

Three terminals from the checkout under test, then the suite:

```sh
npm run emulators:local                    # 1. Auth 9099, Firestore 8080 (project demo-spendly)
npm run emulators:seed                     # 2. once the emulator is up: demo@spendly.test / spendly-demo
npx expo start --web --port 8082 --clear   # 3. --clear matters in a worktree (shared Metro cache)

cd e2e && npm test                         # or: npx playwright test group-loan
```

The first page load after a cold Metro start takes ~2 minutes to bundle; the config's navigation timeout allows for it.

`E2E_BASE_URL` (default `http://localhost:8082`) and `E2E_FIRESTORE_HOST` (default `127.0.0.1:8080`) override the targets. Reports: `npx playwright show-report`; a failed test keeps its trace under `test-results/`.

## Layout

- `playwright.config.ts` — one worker, Chromium, traces on failure.
- `support/app.ts` — sign-in (onboarding → app chooser → login), Group funds navigation, fund creation, the loan form, dialogs, `field()` (locates an input by its visible label; see `docs/GROUP_LOAN_E2E_BUGS.md` B2 for why not `getByLabel`).
- `support/loan.ts` — Loan screen actions: disbursement, member dues, repayments, undo/correct menu, allocation change, close/reopen, and `setUpLoan()` which builds a fund + loan through the UI and reads both documents back.
- `support/firestore.ts` — read-only emulator REST access (`Bearer owner`) to assert what was actually written.
- `group-loan/*.spec.ts` — one file per manual test-case group (`docs/GROUP_LOAN_MANUAL_TEST_CASES.md`), each creating its own fund so files are independent. Files run serially (`test.describe.configure({ mode: "serial" })`) and share one page per file.

Expected money figures are computed by importing the app's own pure helpers from `shared/utils/` (no React Native imports there), never hardcoded.
