import { expect, test, type Page } from "@playwright/test";

import { DEMO_BANK, expectChipSelected, signIn, topSheet } from "../support/app";
import { accountBalance, awaitEvent, fundEvents, getFund, getLoan, round2 } from "../support/firestore";
import { collectDue, openRepaymentMenu, recordRepayment, repaymentRow, setUpLoan, undoRepayment, type LoanFixture } from "../support/loan";

/** GL-MT-008 (undo a repayment, active loan) and GL-MT-009 (correct details while the backend is gated off). */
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
});

test.afterAll(async () => {
  await page.close();
});

test("GL-MT-008: undo adds a reversal, keeps the original struck through, restores totals and the account", async () => {
  const loanBefore = await getLoan(fx.loanId);
  const fundBefore = await getFund(fx.fundId);
  const bankBefore = await accountBalance(DEMO_BANK.id);
  const original = (await fundEvents(fx.fundId)).find((e) => e.kind === "payout")!;

  await undoRepayment(page, "SBI");

  await expect(page.getByText(/· Undone/).first()).toBeVisible();
  const reversal = await awaitEvent(fx.fundId, (e) => e.kind === "reversal", "reversal event");
  const events = await fundEvents(fx.fundId);
  expect(events.find((e) => e.id === original.id)).toBeDefined(); // never deleted
  expect(reversal!.reversedKind).toBe("payout");
  expect(reversal!.reversalOf).toBe(original.id);
  expect(reversal!.amount).toBe(original.amount);
  expect(reversal!.principalPart).toBe(original.principalPart);
  expect(reversal!.interestPart).toBe(original.interestPart);
  expect(reversal!.loanId).toBe(fx.loanId);

  const loan = await getLoan(fx.loanId);
  expect(round2(loanBefore.totals.principalRepaid - loan.totals.principalRepaid)).toBe(original.principalPart);
  expect(round2(loanBefore.totals.interestPaid - loan.totals.interestPaid)).toBe(original.interestPart);
  expect(round2(loan.totals.outstanding - loanBefore.totals.outstanding)).toBe(original.principalPart);
  expect(loan.totals.outstanding).toBe(fx.loan.totals.outstanding);
  expect(loan.schedule).toEqual(fx.loan.schedule);

  const fund = await getFund(fx.fundId);
  expect(round2(fund.byPurpose[fx.loan.purposeId].held - fundBefore.byPurpose[fx.loan.purposeId].held)).toBe(original.amount);
  expect(round2((await accountBalance(DEMO_BANK.id)) - bankBefore)).toBe(original.amount);
});

test("an undone repayment can't be undone again", async () => {
  // The row stays in the list but is no longer actionable (disabled Pressable, no menu).
  const row = repaymentRow(page, "SBI").first();
  await expect(row).toBeVisible();
  await expect(row).toBeDisabled();
  await expect(page.getByText("This repayment", { exact: true })).toHaveCount(0);
});

test("GL-MT-009: Correct details fails closed while the trusted backend is gated off", async () => {
  // A fresh repayment to correct (the first one is undone). Held was restored by the undo.
  const row = fx.loan.schedule[0];
  await recordRepayment(page, { amount: row.payment, principal: row.principal, interest: row.interest, accountName: DEMO_BANK.name, recipient: "SBI again" });
  const loanBefore = await getLoan(fx.loanId);
  const eventsBefore = await fundEvents(fx.fundId);
  const bankBefore = await accountBalance(DEMO_BANK.id);

  const menu = await openRepaymentMenu(page, "SBI again");
  await menu.getByRole("button", { name: "Correct details", exact: true }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText("Correct this repayment", { exact: true }).first()).toBeVisible();
  await expect(sheet.getByPlaceholder("e.g. 10661.85")).toHaveValue(String(row.payment));
  await expectChipSelected(sheet.getByRole("button", { name: `Account ${DEMO_BANK.name}`, exact: true }));
  await sheet.getByPlaceholder("e.g. 10661.85").fill(String(round2(row.payment + 15)));
  await sheet.locator(`xpath=(.//*[normalize-space(.)="Principal part *"])[last()]/following::input[1]`).fill(String(round2(row.principal + 15)));
  await sheet.getByRole("button", { name: "Save correction" }).click();

  // Expected per services/groupFunds/groupLoanAdvanceRemote.ts when the endpoint is off (503); in local
  // test mode the network guard may refuse the call first — either way: an error, the sheet stays, no write.
  const errorToast = page.getByText(/isn't available yet|couldn't|can't|offline|try again|not allowed|blocked/i).first();
  await expect(errorToast).toBeVisible({ timeout: 30_000 });
  test.info().annotations.push({ type: "observed-message", description: (await errorToast.textContent()) ?? "" });
  await expect(sheet.getByText("Correct this repayment", { exact: true }).first()).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Save correction" })).toBeEnabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();

  expect(await getLoan(fx.loanId)).toEqual(loanBefore);
  expect((await fundEvents(fx.fundId)).length).toBe(eventsBefore.length);
  expect(await accountBalance(DEMO_BANK.id)).toBe(bankBefore);
});
