import { expect, test, type Page } from "@playwright/test";

import { DEMO_BANK, expectToast, signIn } from "../support/app";
import { accountBalance, accountEntriesFor, awaitEvent, fundEvents, getFund, getLoan, round2 } from "../support/firestore";
import { collectDue, fillRepayment, openRepaymentSheet, recordRepayment, repaymentRow, setUpLoan, type LoanFixture } from "../support/loan";

/** GL-MT-006 (actual bank repayment, principal/interest split) and GL-MT-007 (insufficient held). */
test.describe.configure({ mode: "serial" });

let page: Page;
let fx: LoanFixture;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signIn(page);
  fx = await setUpLoan(page);
  // Both members pay this month's share, so the repayment purpose holds exactly one installment.
  await collectDue(page, "Ravi", DEMO_BANK.name);
  await collectDue(page, "Sita", DEMO_BANK.name);
});

test.afterAll(async () => {
  await page.close();
});

test("principal and interest must add up to the amount", async () => {
  const sheet = await openRepaymentSheet(page);
  await fillRepayment(sheet, { amount: 8885, principal: 7885, interest: 900, accountName: DEMO_BANK.name });
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await expectToast(page, "Principal and interest must add up to the amount paid.");
  await expect(sheet.getByText("Record a bank repayment", { exact: true }).first()).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  expect((await fundEvents(fx.fundId)).filter((e) => e.kind === "payout")).toHaveLength(0);
});

test("GL-MT-007: a repayment above what the purpose holds is refused, nothing is written", async () => {
  const loanBefore = await getLoan(fx.loanId);
  const fundBefore = await getFund(fx.fundId);
  const eventsBefore = await fundEvents(fx.fundId);
  const bankBefore = await accountBalance(DEMO_BANK.id);
  const held = fundBefore.byPurpose[fx.loan.purposeId].held as number;
  expect(held).toBeGreaterThan(0);
  const tooMuch = round2(held + 1000);

  const sheet = await openRepaymentSheet(page);
  await fillRepayment(sheet, { amount: tooMuch, principal: round2(tooMuch - 1000), interest: 1000, accountName: DEMO_BANK.name });
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await expectToast(page, "That's more than this purpose holds.");
  await expect(sheet.getByText("Record a bank repayment", { exact: true }).first()).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();

  expect(await getLoan(fx.loanId)).toEqual(loanBefore);
  expect((await getFund(fx.fundId)).totals).toEqual(fundBefore.totals);
  expect((await fundEvents(fx.fundId)).length).toBe(eventsBefore.length);
  expect(await accountBalance(DEMO_BANK.id)).toBe(bankBefore);
});

test("more principal than is outstanding is refused", async () => {
  const sheet = await openRepaymentSheet(page);
  const outstanding = fx.loan.totals.outstanding as number;
  await fillRepayment(sheet, { amount: outstanding + 1, principal: outstanding + 1, interest: 0, accountName: DEMO_BANK.name });
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await expectToast(page, "That's more principal than the loan has outstanding.");
  await sheet.getByRole("button", { name: "Cancel" }).click();
});

test("GL-MT-006: one installment with its split lowers outstanding by the principal and debits the account", async () => {
  const loanBefore = await getLoan(fx.loanId);
  const fundBefore = await getFund(fx.fundId);
  const bankBefore = await accountBalance(DEMO_BANK.id);
  const row = fx.loan.schedule[0];
  const input = { amount: row.payment, principal: row.principal, interest: row.interest, accountName: DEMO_BANK.name, recipient: "SBI", reference: "UTR7788" };

  await recordRepayment(page, input);

  await expect(repaymentRow(page, "SBI").first()).toBeVisible();
  await expect(page.getByText(/^1 repayment — this fund's full history has been checked/)).toBeVisible();

  const payout = await awaitEvent(fx.fundId, (e) => e.kind === "payout", "bank repayment event");
  expect(payout!.loanId).toBe(fx.loanId);
  expect(payout!.purposeId).toBe(fx.loan.purposeId);
  expect(payout!.amount).toBe(row.payment);
  expect(payout!.principalPart).toBe(row.principal);
  expect(payout!.interestPart).toBe(row.interest);
  expect(payout!.recipient).toBe("SBI");
  expect(payout!.reference).toBe("UTR7788");
  expect(payout!.accountEntryIds).toHaveLength(1);
  const entries = await accountEntriesFor(payout!.accountEntryIds);
  expect(entries[0].source).toBe("group_fund_payout");

  const loan = await getLoan(fx.loanId);
  expect(round2(loan.totals.principalRepaid - loanBefore.totals.principalRepaid)).toBe(row.principal);
  expect(round2(loan.totals.interestPaid - loanBefore.totals.interestPaid)).toBe(row.interest);
  expect(round2(loanBefore.totals.outstanding - loan.totals.outstanding)).toBe(row.principal);
  expect(loan.schedule).toEqual(loanBefore.schedule);

  const fund = await getFund(fx.fundId);
  expect(round2(fundBefore.byPurpose[fx.loan.purposeId].held - fund.byPurpose[fx.loan.purposeId].held)).toBe(row.payment);
  expect(round2(fund.totals.payouts - fundBefore.totals.payouts)).toBe(row.payment);
  expect(round2(bankBefore - (await accountBalance(DEMO_BANK.id)))).toBe(row.payment);
});
