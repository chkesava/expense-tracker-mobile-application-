import { expect, test, type Page } from "@playwright/test";

import { DEMO_BANK, gotoFund, signIn, topSheet } from "../support/app";
import { DEMO_UID, allAccountBalances, awaitLoan, fundEvents, getFund, getLoan } from "../support/firestore";
import { closeLoan, collectDue, openRepaymentMenu, recordRepayment, reopenLoan, setUpLoan, type LoanFixture } from "../support/loan";

/**
 * GL-MT-012 (close a fully repaid loan), the closed-loan half of GL-MT-008
 * (Undo hidden), and GL-MT-013 (reopen with a mandatory reason). A one-month
 * loan reaches zero outstanding with a single repayment.
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let fx: LoanFixture;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signIn(page);
  fx = await setUpLoan(page, { name: "Short loan", sanctioned: 10_000, interestBearing: 10_000, annualRatePct: 12, tenureMonths: 1 });
  await collectDue(page, "Ravi", DEMO_BANK.name);
  await collectDue(page, "Sita", DEMO_BANK.name);
});

test.afterAll(async () => {
  await page.close();
});

test("Close this loan is offered only once outstanding is zero", async () => {
  await expect(page.getByRole("button", { name: "Close this loan" })).toHaveCount(0);
  const row = fx.loan.schedule[0];
  expect(fx.loan.schedule).toHaveLength(1);
  await recordRepayment(page, { amount: row.payment, principal: row.principal, interest: row.interest, accountName: DEMO_BANK.name, recipient: "SBI" });
  expect((await getLoan(fx.loanId)).totals.outstanding).toBe(0);
  await expect(page.getByRole("button", { name: "Close this loan" })).toBeVisible();
});

test("GL-MT-012: closing archives the loan's purposes, clears activeLoanId and rewrites no history", async () => {
  const loanBefore = await getLoan(fx.loanId);
  const eventsBefore = await fundEvents(fx.fundId);
  const balancesBefore = await allAccountBalances();

  await closeLoan(page);

  await expect(page.getByRole("button", { name: "Close this loan" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reopen this loan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record a bank repayment" })).toHaveCount(0);
  await expect(page.getByText("Closed — no further repayments can be recorded")).toBeVisible();

  const loan = await awaitLoan(fx.loanId, (l) => l.status === "closed", "closed loan");
  expect(loan.status).toBe("closed");
  expect(typeof loan.closedAtMs).toBe("number");
  expect(loan.schedule).toEqual(loanBefore.schedule);
  expect(loan.allocations).toEqual(loanBefore.allocations);
  expect(loan.totals).toEqual(loanBefore.totals);
  const fund = await getFund(fx.fundId);
  expect(fund.activeLoanId).toBeNull();
  for (const p of fund.purposes.filter((x: any) => x.loanId === fx.loanId)) expect(p.archived).toBe(true);
  expect((await fundEvents(fx.fundId)).length).toBe(eventsBefore.length);
  expect(await allAccountBalances()).toEqual(balancesBefore);
});

test("a closed loan stays reachable from its fund, by link, and after a reload", async () => {
  await gotoFund(page, fx.fundId);
  // No active loan any more, so a new one may start — and the closed one is listed.
  await expect(page.getByRole("button", { name: "Start a loan" })).toBeVisible();
  await expect(page.getByText("Past loans")).toBeVisible();
  const past = page.getByRole("button", { name: `${fx.loan.name}, closed loan. View`, exact: true });
  await expect(past).toBeVisible();
  await past.click();
  await expect(page).toHaveURL(new RegExp(`/group-funds/${fx.fundId}/loan\\?loan=${fx.loanId}$`));
  await expect(page.getByText("Loan overview", { exact: true })).toBeVisible();
  await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("Loan overview", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
  // Without the link, the fund has no active loan to show.
  await gotoLoanEmpty(page, fx.fundId);
  await page.goto(`/group-funds/${fx.fundId}/loan?loan=${fx.loanId}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Loan overview", { exact: true })).toBeVisible({ timeout: 60_000 });
});

async function gotoLoanEmpty(p: Page, fundId: string) {
  await p.goto(`/group-funds/${fundId}/loan`, { waitUntil: "domcontentloaded" });
  await expect(p.getByText("No active loan", { exact: true })).toBeVisible({ timeout: 60_000 });
}

test("GL-MT-008 (closed): the repayment menu offers Correct details only, never Undo", async () => {
  const menu = await openRepaymentMenu(page, "SBI");
  await expect(menu.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
  await expect(menu.getByRole("button", { name: "Correct details", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu.getByText("This repayment", { exact: true })).toBeHidden();
});

test("GL-MT-013: reopening needs a reason and is recorded in reopenHistory, history untouched", async () => {
  const loanBefore = await getLoan(fx.loanId);
  await page.getByRole("button", { name: "Reopen this loan" }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Reopen this loan", { exact: true }).first()).toBeVisible();
  // Blank reason: the primary action is not available at all.
  await expect(sheet.getByRole("button", { name: "Review and reopen" })).toBeDisabled();
  await sheet.getByPlaceholder("Why this loan needs to be reopened").fill("   ");
  await expect(sheet.getByRole("button", { name: "Review and reopen" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();

  const reason = "Correcting a repayment amount from the bank statement";
  await reopenLoan(page, reason);

  await expect(page.getByText("Active", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/^Reopened /)).toBeVisible();
  await expect(page.getByRole("button", { name: "Reopen this loan" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record a bank repayment" })).toBeVisible();

  const loan = await awaitLoan(fx.loanId, (l) => l.status === "active", "reopened loan");
  expect(loan.status).toBe("active");
  expect(typeof loan.reopenedAtMs).toBe("number");
  expect(loan.reopenHistory).toHaveLength(1);
  expect(loan.reopenHistory[0]).toMatchObject({ reason, by: DEMO_UID });
  expect(loan.schedule).toEqual(loanBefore.schedule);
  expect(loan.totals).toEqual(loanBefore.totals);
  expect(loan.allocations).toEqual(loanBefore.allocations);
  expect((await getFund(fx.fundId)).activeLoanId).toBe(fx.loanId);
});
