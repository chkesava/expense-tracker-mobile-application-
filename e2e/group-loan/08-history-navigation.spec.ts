import { expect, test, type Page } from "@playwright/test";

import { DEMO_BANK, createFund, expectChipSelected, gotoFund, gotoLoan, monthLabel, signIn, uniqueName } from "../support/app";
import { getLoan } from "../support/firestore";
import { collectDue, recordRepayment, repaymentRow, setUpLoan, undoRepayment, type LoanFixture } from "../support/loan";

/** GL-MT-014 (history survives everything) and GL-MT-015 (navigation in every state). */
test.describe.configure({ mode: "serial" });

let page: Page;
let fx: LoanFixture;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signIn(page);
  fx = await setUpLoan(page);
  await collectDue(page, "Ravi", DEMO_BANK.name);
  await collectDue(page, "Sita", DEMO_BANK.name);
  const row = fx.loan.schedule[0];
  await recordRepayment(page, { amount: row.payment, principal: row.principal, interest: row.interest, accountName: DEMO_BANK.name, recipient: "SBI" });
  await undoRepayment(page, "SBI");
});

test.afterAll(async () => {
  await page.close();
});

test("GL-MT-014: the undone repayment stays listed, the caption is honest, the schedule is unchanged", async () => {
  await gotoLoan(page, fx.fundId);
  const row = repaymentRow(page, "SBI").first();
  await expect(row).toBeVisible();
  await expect(row).toContainText("Undone");
  await expect(page.getByText(/^1 repayment — this fund's full history has been checked, nothing older remains\.$/)).toBeVisible();
  const loan = await getLoan(fx.loanId);
  expect(loan.schedule).toEqual(fx.loan.schedule);
  await expect(page.getByText(/^#\d+ · /)).toHaveCount(fx.loan.schedule.length);
  for (const r of loan.schedule) await expect(page.getByText(`#${r.installment} · ${monthLabel(r.period)}`)).toBeVisible();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
});

test("GL-MT-015: Go back walks Loan → fund → Group funds tab", async () => {
  await gotoFund(page, fx.fundId);
  await page.getByRole("button", { name: "View loan" }).click();
  await expect(page).toHaveURL(new RegExp(`/group-funds/${fx.fundId}/loan$`));
  await page.getByRole("button", { name: "Go back" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/group-funds/${fx.fundId}$`));
  await expect(page.getByText(fx.fundName, { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Go back" }).first().click();
  await expect(page).toHaveURL(/\/ledger/);
  // The section tabs are Chips: on web their selected state is only visible as weight (register B4).
  await expectChipSelected(page.getByRole("tab", { name: "Group funds" }));
  await expectChipSelected(page.getByRole("tab", { name: "Receivables" }), false);
  await expect(page.getByText(fx.fundName, { exact: true }).first()).toBeVisible();
});

test("GL-MT-015: the browser's own back button from the Loan screen lands on the fund", async () => {
  await gotoFund(page, fx.fundId);
  await page.getByRole("button", { name: "View loan" }).click();
  await expect(page.getByText("Loan overview", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Held for others").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "View loan" })).toBeVisible();
});

test("GL-MT-015: a reload on the Loan screen recovers without a blank page", async () => {
  await gotoLoan(page, fx.fundId);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("Loan overview", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(fx.loan.name, { exact: true }).first()).toBeVisible();
});

test("GL-MT-015: a fund without a loan shows the No active loan state at /loan", async () => {
  const fundId = await createFund(page, { name: uniqueName("No loan"), purpose: "Festival", members: ["Ravi"] });
  await page.goto(`/group-funds/${fundId}/loan`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("No active loan", { exact: true })).toBeVisible();
  await expect(page.getByText("This fund doesn't have a loan set up right now.")).toBeVisible();
  await page.getByRole("button", { name: "Go back" }).first().click();
  await expect(page.getByText("Held for others").first()).toBeVisible();
});

test("GL-MT-015: an unknown fund id shows the not-here state, not a crash", async () => {
  await page.goto("/group-funds/does-not-exist/loan", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("This fund isn't here")).toBeVisible();
  await page.goto("/group-funds/does-not-exist", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("This fund isn't here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to group funds" })).toBeVisible();
});
