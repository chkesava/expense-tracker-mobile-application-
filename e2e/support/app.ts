import { expect, type Locator, type Page } from "@playwright/test";

import { DEMO_EMAIL, DEMO_PASSWORD, findFundByName, waitForDoc } from "./firestore";

/**
 * Shared page-level helpers for the Spendly web app in local test mode.
 * Every selector here was read from the component source; a spec should
 * go through these rather than repeat raw selectors.
 */

/** Sign in as the seeded demo user and confirm the app is in test mode. */
export async function signIn(page: Page): Promise<void> {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  // app/index.tsx: a fresh browser context goes onboarding → /welcome (the
  // Expense / Ganesh chooser) → the product's login form → the app. A context
  // that is already signed in goes straight to the app.
  const email = page.getByPlaceholder("you@example.com");
  const onboardingSignIn = page.getByRole("button", { name: /Already have an account\? Sign In/ });
  const chooser = page.getByText("Expense Tracker", { exact: true }).first();
  const testPill = page.getByText("TEST DATA", { exact: true }).first();
  await expect(onboardingSignIn.or(chooser).or(email).or(testPill).first()).toBeVisible({ timeout: 120_000 });
  if (await onboardingSignIn.isVisible().catch(() => false)) await onboardingSignIn.click();
  await expect(chooser.or(email).or(testPill).first()).toBeVisible({ timeout: 60_000 });
  if (await chooser.isVisible().catch(() => false)) await chooser.click();
  await expect(email.or(testPill).first()).toBeVisible({ timeout: 60_000 });
  if (await email.isVisible().catch(() => false)) {
    await email.fill(DEMO_EMAIL);
    await page.getByPlaceholder("••••••••").fill(DEMO_PASSWORD);
    await page.getByText("Sign in", { exact: true }).click();
  }
  // AppBarBrand: the yellow pill only renders when the emulator host is set
  // (SPENDLY-175), so this also proves the run is not on production.
  await expect(testPill).toBeVisible({ timeout: 90_000 });
}

export async function gotoGroupFunds(page: Page): Promise<void> {
  await page.goto("/ledger?tab=groupFunds", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("tab", { name: "Group funds" })).toBeVisible();
  // The section's own body: either the empty state's CTA or the list's button.
  await expect(page.getByRole("button", { name: /^(New group fund|Create a group fund)$/ }).first()).toBeVisible({ timeout: 60_000 });
}

/** The newest open sheet/dialog; the page itself when none is open. */
export function topSheet(page: Page): Locator {
  return page.getByRole("dialog").last();
}

/**
 * The text input that follows a visible label such as "Loan name *".
 *
 * Why not `getByLabel`: `components/ui/Input` drops the `accessibilityLabel`
 * every Group Funds form passes — on web each field renders as
 * `textbox "Input Field"` (logged as a finding in docs/GROUP_LOAN_E2E_BUGS.md),
 * so the label text is the only stable handle.
 */
export function field(scope: Locator | Page, label: string): Locator {
  const quoted = label.includes('"') ? `'${label}'` : `"${label}"`;
  // `normalize-space(.)` reads the whole element (a label like
  // `{"Sanctioned principal (group)"} *` is two text nodes); `[last()]` keeps
  // the innermost element so an ancestor wrapper with the same text can't
  // produce a second match.
  return scope.locator(`xpath=(.//*[normalize-space(.)=${quoted}])[last()]/following::input[1]`);
}

export type FundSpec = {
  name: string;
  purpose: string;
  members: string[];
};

/**
 * Creates a Group Fund through the UI (Ledger → Group funds → New group fund)
 * and lands on its screen. Returns the fund id the app minted.
 */
export async function createFund(page: Page, spec: FundSpec): Promise<string> {
  await gotoGroupFunds(page);
  const open = page.getByRole("button", { name: /^(New group fund|Create a group fund)$/ }).first();
  await open.click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("New group fund", { exact: true })).toBeVisible();
  await field(sheet, "Name *").fill(spec.name);
  await sheet.getByPlaceholder("Purpose name").first().fill(spec.purpose);
  for (let i = 0; i < spec.members.length; i++) {
    await sheet.getByRole("button", { name: "Add member" }).click();
    await sheet.getByPlaceholder("Member name").nth(i).fill(spec.members[i]);
  }
  await sheet.getByRole("button", { name: "Create fund" }).click();
  // The list pushes /group-funds/{id} once the write lands.
  await expect(page.getByRole("button", { name: "Start a loan" })).toBeVisible();
  const fund = await waitForDoc(async () => (await findFundByName(spec.name)) ?? undefined, `fund "${spec.name}"`);
  return fund.id;
}

export async function gotoFund(page: Page, fundId: string): Promise<void> {
  await page.goto(`/group-funds/${fundId}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Held for others").first()).toBeVisible();
}

export async function gotoLoan(page: Page, fundId: string): Promise<void> {
  await page.goto(`/group-funds/${fundId}/loan`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Loan overview", { exact: true })).toBeVisible();
}

export type LoanTerms = {
  name: string;
  sanctioned: number;
  interestBearing: number;
  annualRatePct: number;
  /** One of the two tenure modes. */
  tenureMonths?: number;
  monthlyInstallment?: number;
  /** Member names to leave selected (default: everyone eligible). */
  participants?: string[];
  note?: string;
};

/** Fills "Set up a loan" but does not submit; returns the sheet locator. */
export async function fillLoanForm(page: Page, terms: LoanTerms): Promise<Locator> {
  await page.getByRole("button", { name: "Start a loan" }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Set up a loan", { exact: true })).toBeVisible();
  await field(sheet, "Loan name *").fill(terms.name);
  await field(sheet, "Sanctioned principal (group) *").fill(String(terms.sanctioned));
  await field(sheet, "Interest-bearing principal *").fill(String(terms.interestBearing));
  await field(sheet, "Annual interest rate (%) *").fill(String(terms.annualRatePct));
  if (terms.monthlyInstallment !== undefined) {
    await sheet.getByRole("button", { name: "Fixed monthly installment" }).click();
    await field(sheet, "Monthly installment (group total) *").fill(String(terms.monthlyInstallment));
  } else if (terms.tenureMonths !== undefined) {
    await field(sheet, "Tenure (months) *").fill(String(terms.tenureMonths));
  }
  if (terms.participants) {
    // Every eligible member starts selected; turn off the ones not wanted.
    const modeChips = ["Total for the group", "Per member", "Fixed number of months", "Fixed monthly installment", "Cancel", "Create loan", "Previous month", "Next month"];
    for (const chip of await sheet.getByRole("button").all()) {
      const label = (await chip.getAttribute("aria-label")) ?? "";
      if (!label || modeChips.includes(label)) continue;
      const wanted = terms.participants.includes(label);
      if ((await isChipSelected(chip)) !== wanted) await chip.click();
    }
  }
  if (terms.note) await field(sheet, "Note (optional)").fill(terms.note);
  return sheet;
}

/** Sets up a loan on the fund screen and waits for the sheet to close. */
export async function createLoan(page: Page, terms: LoanTerms): Promise<void> {
  const sheet = await fillLoanForm(page, terms);
  await sheet.getByRole("button", { name: "Create loan" }).click();
  await expect(sheet).toBeHidden();
}

export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByText(text).first()).toBeVisible({ timeout: 10_000 });
}

/** Picks the chip for an account ("Account HDFC Savings") inside the open sheet. */
export async function pickAccount(sheet: Locator, accountName: string): Promise<void> {
  await sheet.getByRole("button", { name: `Account ${accountName}`, exact: true }).click();
}

/**
 * Whether a `Chip` is selected. On web nothing in the accessibility tree says
 * so (react-native-web 0.21 ignores `accessibilityState`; register B4), so
 * this reads the one rendered difference: the label's weight (700 selected,
 * 600 not — `components/ui/Chip.tsx`).
 */
export async function isChipSelected(chip: Locator): Promise<boolean> {
  const weight = await chip.locator("div").last().evaluate((el) => getComputedStyle(el).fontWeight);
  return weight === "700" || weight === "bold";
}

export async function expectChipSelected(chip: Locator, selected = true): Promise<void> {
  await expect
    .poll(async () => isChipSelected(chip), { message: `chip selected should be ${selected}` })
    .toBe(selected);
}

/** Confirmation dialogs render above the sheet; the button label is unique per dialog. */
export async function confirmDialog(page: Page, title: string, button: string): Promise<void> {
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: button, exact: true }).click();
}

export const DEMO_BANK = { id: "acct-bank", name: "HDFC Savings" } as const;
export const DEMO_CASH = { id: "acct-cash", name: "Cash Wallet" } as const;

/** A name no other run has used, so a rerun never collides with leftovers. */
export function uniqueName(prefix: string): string {
  return `${prefix} ${new Date().toISOString().slice(5, 19).replace(/[-:T]/g, "")}`;
}

export function currentPeriod(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(y, m - 1 + months, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
}
