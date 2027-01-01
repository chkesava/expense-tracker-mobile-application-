import { expect, test, type Page } from "@playwright/test";

import { DEMO_BANK, expectToast, gotoLoan, signIn, topSheet } from "../support/app";
import { accountEntriesFor, allAccountBalances, awaitLoan, fundEvents, getFund, getLoan, round2 } from "../support/firestore";
import { recordDisbursement, setUpLoan, type LoanFixture } from "../support/loan";

/** GL-MT-003: the bank's disbursement — once, accountless, never income. */
test.describe.configure({ mode: "serial" });

let page: Page;
let fx: LoanFixture;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signIn(page);
  fx = await setUpLoan(page);
});

test.afterAll(async () => {
  await page.close();
});

test("refuses more than the sanctioned amount before any write", async () => {
  await expect(page.getByText("Not yet disbursed")).toBeVisible();
  await page.getByRole("button", { name: "Record bank disbursement" }).click();
  const sheet = topSheet(page);
  await sheet.getByPlaceholder("e.g. 120000").fill(String(fx.loan.sanctionedPrincipal + 1));
  await sheet.getByRole("button", { name: "Record disbursement" }).click();
  await expectToast(page, "That's more than the loan's sanctioned amount.");
  await expect(sheet.getByText("Record bank disbursement", { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  expect((await getLoan(fx.loanId)).totals.disbursedPrincipal ?? 0).toBe(0);
});

test("GL-MT-003: a partial disbursement is held by the fund, credits no account, is not income", async () => {
  const balancesBefore = await allAccountBalances();
  const fundBefore = await getFund(fx.fundId);
  const amount = 100_000; // less than the 120,000 sanctioned — partial is valid by design

  await recordDisbursement(page, amount, "UTR123456");

  await expect(page.getByRole("button", { name: "Record bank disbursement" })).toHaveCount(0);
  await expect(page.getByText("Not yet disbursed")).toHaveCount(0);
  await expect(page.getByText("Disbursed so far", { exact: true })).toBeVisible();
  await expect(page.getByText("Remaining to disburse", { exact: true })).toBeVisible();

  const loan = await awaitLoan(fx.loanId, (l) => (l.totals.disbursedPrincipal ?? 0) > 0, "disbursed totals");
  expect(loan.totals.disbursedPrincipal).toBe(amount);
  // The schedule runs on the interest-bearing principal; a disbursement never touches it.
  expect(loan.interestBearingPrincipal).toBe(fx.loan.interestBearingPrincipal);
  expect(loan.totals.outstanding).toBe(fx.loan.totals.outstanding);

  const events = await fundEvents(fx.fundId);
  const disbursement = events.find((e) => e.kind === "loan_disbursement");
  expect(disbursement).toBeDefined();
  expect(disbursement!.amount).toBe(amount);
  expect(disbursement!.reference).toBe("UTR123456");
  expect(disbursement!.loanId).toBe(fx.loanId);
  expect(disbursement!.purposeId).toBe(loan.proceedsPurposeId);
  expect(disbursement!.accountId).toBeUndefined();
  expect(disbursement!.accountEntryIds ?? []).toEqual([]);
  expect(await accountEntriesFor([disbursement!.id])).toEqual([]);

  const fund = await getFund(fx.fundId);
  expect(round2(fund.totals.held - fundBefore.totals.held)).toBe(amount);
  expect(fund.totals.loanDisbursed).toBe(amount);
  expect(fund.byPurpose[loan.proceedsPurposeId].held).toBe(amount);
  // Contributions and the repayment purpose are untouched by the bank's money.
  expect(fund.totals.contributions).toBe(fundBefore.totals.contributions);
  expect(fund.byPurpose[loan.purposeId]?.held ?? 0).toBe(fundBefore.byPurpose[loan.purposeId]?.held ?? 0);
  expect(await allAccountBalances()).toEqual(balancesBefore);
});

test("the disbursement is one-shot: the button never returns, even below the sanctioned amount", async () => {
  await gotoLoan(page, fx.fundId);
  await expect(page.getByText("Disbursed so far", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record bank disbursement" })).toHaveCount(0);
  expect((await fundEvents(fx.fundId)).filter((e) => e.kind === "loan_disbursement")).toHaveLength(1);
});
