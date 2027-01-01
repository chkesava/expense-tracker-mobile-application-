import { expect, type Locator, type Page } from "@playwright/test";

import { confirmDialog, createFund, createLoan, field, gotoLoan, isChipSelected, topSheet, uniqueName, type LoanTerms } from "./app";
import { getFund, getLoan, waitForDoc } from "./firestore";

export type LoanFixture = {
  fundId: string;
  fundName: string;
  loanId: string;
  fund: Record<string, any>;
  loan: Record<string, any>;
  memberId: (name: string) => string;
};

/** Standard terms from docs/GROUP_LOAN_MANUAL_TEST_CASES.md §2. */
export const STANDARD_TERMS: LoanTerms = { name: "SBI Loan", sanctioned: 120_000, interestBearing: 100_000, annualRatePct: 12, tenureMonths: 12 };

/**
 * A fresh fund (Ravi, Sita) with a loan on it, created through the UI, and
 * the stored documents read back from the emulator. Lands on the Loan screen.
 */
export async function setUpLoan(page: Page, terms: LoanTerms = STANDARD_TERMS, prefix = "Dokra QA"): Promise<LoanFixture> {
  const fundName = uniqueName(prefix);
  const fundId = await createFund(page, { name: fundName, purpose: "Loan repayment", members: ["Ravi", "Sita"] });
  await createLoan(page, terms);
  const fund = await waitForDoc(async () => {
    const f = await getFund(fundId);
    return typeof f.activeLoanId === "string" ? f : undefined;
  }, "fund.activeLoanId");
  const loanId = fund.activeLoanId as string;
  const loan = await getLoan(loanId);
  await gotoLoan(page, fundId);
  return {
    fundId,
    fundName,
    loanId,
    fund,
    loan,
    memberId: (name) => {
      const m = fund.members.find((x: any) => x.name === name);
      if (!m) throw new Error(`no member ${name}`);
      return m.id;
    },
  };
}

/**
 * Loan-screen actions, each written from the sheet/section source in
 * `components/groupFunds/*` and `app/(app)/group-funds/[id]/loan.tsx`.
 * Every helper leaves the page on the Loan screen with the sheet closed.
 */

export async function recordDisbursement(page: Page, amount: number, reference?: string): Promise<void> {
  await page.getByRole("button", { name: "Record bank disbursement" }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Record bank disbursement", { exact: true })).toBeVisible();
  await sheet.getByPlaceholder("e.g. 120000").fill(String(amount));
  if (reference) await field(sheet, "Bank reference (optional)").fill(reference);
  await sheet.getByRole("button", { name: "Record disbursement" }).click();
  await expect(sheet).toBeHidden();
}

/** The "Member dues" row for a member; `state` narrows to Paid / Partly paid / Not paid. */
export function duesRow(page: Page, member: string, state?: "Paid" | "Partly paid" | "Not paid"): Locator {
  const pattern = state ? new RegExp(`^${member}, ${state},`) : new RegExp(`^${member}, `);
  return page.getByRole("button", { name: pattern }).or(page.getByLabel(pattern));
}

/** Opens a member's due from the Loan screen and returns the open "Add contribution" sheet. */
export async function openDue(page: Page, member: string): Promise<Locator> {
  await duesRow(page, member).first().click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Add contribution", { exact: true }).first()).toBeVisible();
  return sheet;
}

export async function collectDue(page: Page, member: string, accountName: string, amount?: number): Promise<void> {
  const sheet = await openDue(page, member);
  if (amount !== undefined) await sheet.getByPlaceholder("e.g. 6000").fill(String(amount));
  await sheet.getByRole("button", { name: `Account ${accountName}`, exact: true }).click();
  await sheet.getByRole("button", { name: "Add contribution", exact: true }).click();
  await expect(sheet).toBeHidden();
}

export type RepaymentInput = {
  amount: number;
  principal: number;
  interest: number;
  accountName: string;
  recipient?: string;
  reference?: string;
};

/** Fills "Record a bank repayment" (or the correction sheet when already open) without submitting. */
export async function fillRepayment(sheet: Locator, input: RepaymentInput): Promise<void> {
  await sheet.getByPlaceholder("e.g. 10661.85").fill(String(input.amount));
  await field(sheet, "Principal part *").fill(String(input.principal));
  await field(sheet, "Interest part *").fill(String(input.interest));
  await sheet.getByRole("button", { name: `Account ${input.accountName}`, exact: true }).click();
  if (input.recipient !== undefined) await field(sheet, "Paid to (optional)").fill(input.recipient);
  if (input.reference !== undefined) await field(sheet, "Reference (optional)").fill(input.reference);
}

export async function openRepaymentSheet(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Record a bank repayment" }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Record a bank repayment", { exact: true }).first()).toBeVisible();
  return sheet;
}

export async function recordRepayment(page: Page, input: RepaymentInput): Promise<void> {
  const sheet = await openRepaymentSheet(page);
  await fillRepayment(sheet, input);
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await expect(sheet).toBeHidden();
}

/** A repayment row under "Bank repayments (actual)": title "Paid to <recipient>" or "Payout". */
export function repaymentRow(page: Page, recipient?: string): Locator {
  return page.getByRole("button", { name: recipient ? new RegExp(`^Paid to ${recipient},`) : /^(Paid to .*|Payout),/ });
}

/** Taps a repayment row and returns once the "This repayment" menu is open. */
export async function openRepaymentMenu(page: Page, recipient?: string): Promise<Locator> {
  await repaymentRow(page, recipient).first().click();
  const menu = topSheet(page);
  await expect(menu.getByText("This repayment", { exact: true })).toBeVisible();
  return menu;
}

export async function undoRepayment(page: Page, recipient?: string): Promise<void> {
  const menu = await openRepaymentMenu(page, recipient);
  await menu.getByRole("button", { name: "Undo", exact: true }).click();
  await confirmDialog(page, "Undo this payout?", "Undo");
  // The write lands through the outbox; the row reads "Undone" once the
  // reversal is in the history, so a spec can read Firestore after this.
  await expect(page.getByText(/· Undone/).first()).toBeVisible();
}

export async function closeLoan(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Close this loan" }).click();
  await confirmDialog(page, "Close this loan?", "Close loan");
  await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
}

export async function reopenLoan(page: Page, reason: string): Promise<void> {
  await page.getByRole("button", { name: "Reopen this loan" }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Reopen this loan", { exact: true }).first()).toBeVisible();
  await sheet.getByPlaceholder("Why this loan needs to be reopened").fill(reason);
  await sheet.getByRole("button", { name: "Review and reopen" }).click();
  await confirmDialog(page, "Reopen this loan?", "Approve and reopen");
  await expect(sheet).toBeHidden();
}

export type AllocationChange = { effectiveLabel: string; members: string[]; note?: string };

/**
 * Proposes, reviews and approves an allocation change from the Loan screen.
 * The sheet opens on the earliest month allowed (the month after the latest
 * allocation, or this month), so the target is reached by label, not by count.
 */
export async function changeAllocation(page: Page, change: AllocationChange): Promise<void> {
  await page.getByRole("button", { name: "Propose an allocation change" }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Propose an allocation change", { exact: true }).first()).toBeVisible();
  for (let i = 0; i < 24 && !(await sheet.getByText(change.effectiveLabel, { exact: true }).isVisible()); i++) {
    await sheet.getByRole("button", { name: "Next month" }).click();
  }
  await expect(sheet.getByText(change.effectiveLabel, { exact: true })).toBeVisible();
  const controls = ["Cancel", "Review change", "Previous month", "Next month"];
  for (const chip of await sheet.getByRole("button").all()) {
    const label = (await chip.getAttribute("aria-label")) ?? "";
    if (!label || controls.includes(label)) continue;
    const wanted = change.members.includes(label);
    if ((await isChipSelected(chip)) !== wanted) await chip.click();
  }
  if (change.note) await sheet.getByPlaceholder("Why this change").fill(change.note);
  await sheet.getByRole("button", { name: "Review change" }).click();
  await confirmDialog(page, "Approve this allocation change?", "Approve and save");
  await expect(sheet).toBeHidden();
}
