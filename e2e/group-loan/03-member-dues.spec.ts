import { expect, test, type Page } from "@playwright/test";

import { memberDuesFor } from "../../shared/utils/groupLoanMath";
import { DEMO_BANK, currentPeriod, expectChipSelected, signIn } from "../support/app";
import { accountBalance, accountEntriesFor, awaitEvent, getFund, round2 } from "../support/firestore";
import { collectDue, duesRow, openDue, setUpLoan, type LoanFixture } from "../support/loan";

/** GL-MT-004 (member-wise dues) and GL-MT-005 (purpose locked to the loan). */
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

test("GL-MT-005: the contribution sheet opened from a due is pinned to the loan's own purpose", async () => {
  await expect(duesRow(page, "Ravi", "Not paid").first()).toBeVisible();
  await expect(duesRow(page, "Sita", "Not paid").first()).toBeVisible();
  const sheet = await openDue(page, "Ravi");
  const locked = sheet.getByRole("button", { name: `Purpose ${fx.loan.name}, fixed`, exact: true });
  await expect(locked).toBeVisible();
  await expectChipSelected(locked);
  await expect(locked).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "Purpose Loan repayment", exact: true })).toHaveCount(0);
  await locked.click({ force: true });
  await expectChipSelected(locked);
  // Prefilled with this member's share of this month's installment (the same split the dues section uses).
  const dues = memberDuesFor(fx.loan as any, currentPeriod());
  const expected = dues?.dues[fx.memberId("Ravi")];
  expect(expected).toBeGreaterThan(0);
  await expect(sheet.getByPlaceholder("e.g. 6000")).toHaveValue(String(expected));
  await expectChipSelected(sheet.getByRole("button", { name: "Paid by Ravi", exact: true }));
  await expectChipSelected(sheet.getByRole("button", { name: "Paid by Sita", exact: true }), false);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
});

test("GL-MT-004: collecting Ravi's due marks it Paid, credits the account once and links the entry", async () => {
  const bankBefore = await accountBalance(DEMO_BANK.id);
  const fundBefore = await getFund(fx.fundId);
  const dues = memberDuesFor(fx.loan as any, currentPeriod())!;
  const raviId = fx.memberId("Ravi");
  const amount = dues.dues[raviId];

  await collectDue(page, "Ravi", DEMO_BANK.name);

  await expect(duesRow(page, "Ravi", "Paid").first()).toBeVisible();
  await expect(duesRow(page, "Sita", "Not paid").first()).toBeVisible();

  const contribution = await awaitEvent(fx.fundId, (e) => e.kind === "contribution" && e.memberId === raviId, "Ravi's contribution");
  expect(contribution!.amount).toBe(amount);
  expect(contribution!.purposeId).toBe(fx.loan.purposeId);
  expect(contribution!.loanId).toBe(fx.loanId);
  expect(contribution!.period).toBe(currentPeriod());
  expect(contribution!.accountId).toBe(DEMO_BANK.id);
  expect(contribution!.accountEntryIds).toHaveLength(1);
  const entries = await accountEntriesFor(contribution!.accountEntryIds);
  expect(entries).toHaveLength(1);
  expect(entries[0].source).toBe("group_fund_contribution");
  expect(entries[0].accountId).toBe(DEMO_BANK.id);

  const fund = await getFund(fx.fundId);
  expect(round2(fund.totals.contributions - fundBefore.totals.contributions)).toBe(amount);
  expect(round2(fund.totals.held - fundBefore.totals.held)).toBe(amount);
  expect(round2(fund.byPurpose[fx.loan.purposeId].held - (fundBefore.byPurpose[fx.loan.purposeId]?.held ?? 0))).toBe(amount);
  expect(round2((fund.heldByAccount[DEMO_BANK.id] ?? 0) - (fundBefore.heldByAccount[DEMO_BANK.id] ?? 0))).toBe(amount);
  expect(round2((await accountBalance(DEMO_BANK.id)) - bankBefore)).toBe(amount);
});

test("a paid member's row is no longer tappable; the other member still is", async () => {
  await expect(duesRow(page, "Ravi", "Paid").first()).toBeVisible();
  // Paid rows drop their button role (nothing to collect), so only Sita is offered.
  await expect(page.getByRole("button", { name: /^Ravi, Paid/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Sita, Not paid/ })).toHaveCount(1);
});
