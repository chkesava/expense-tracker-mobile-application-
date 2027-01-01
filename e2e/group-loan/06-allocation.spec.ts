import { expect, test, type Page } from "@playwright/test";

import { currentPeriod, expectChipSelected, monthLabel, shiftPeriod, signIn, topSheet } from "../support/app";
import { DEMO_UID, allAccountBalances, awaitLoan, getLoan } from "../support/firestore";
import { changeAllocation, duesRow, setUpLoan, type LoanFixture } from "../support/loan";

/** GL-MT-010 (propose + approve an allocation change) and GL-MT-011 (future-effective only). */
test.describe.configure({ mode: "serial" });

let page: Page;
let fx: LoanFixture;
const NOW = currentPeriod();
const NEXT = shiftPeriod(NOW, 1);

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signIn(page);
  fx = await setUpLoan(page);
});

test.afterAll(async () => {
  await page.close();
});

test("the current allocation lists both members and the change needs at least one member", async () => {
  await expect(page.getByText("Member allocations")).toBeVisible();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  await expect(page.getByText("Scheduled for later")).toHaveCount(0);
  await page.getByRole("button", { name: "Propose an allocation change" }).click();
  const sheet = topSheet(page);
  // Opens on the current split (both selected) from the earliest allowed month.
  await expectChipSelected(sheet.getByRole("button", { name: "Ravi", exact: true }));
  await expectChipSelected(sheet.getByRole("button", { name: "Sita", exact: true }));
  await expect(sheet.getByRole("button", { name: "Previous month" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Ravi", exact: true }).click();
  await sheet.getByRole("button", { name: "Sita", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Review change" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
});

test("GL-MT-010: a change from next month with only Ravi is appended after explicit approval", async () => {
  const before = await getLoan(fx.loanId);
  const balancesBefore = await allAccountBalances();

  await changeAllocation(page, { effectiveLabel: monthLabel(NEXT), members: ["Ravi"], note: "Sita opted out from next month" });

  await expect(page.getByText("Scheduled for later")).toBeVisible();
  await expect(page.getByText(`From ${monthLabel(NEXT)}`)).toBeVisible();
  await expect(page.getByText(/Sita opted out from next month/)).toBeVisible();

  const loan = await awaitLoan(fx.loanId, (l) => l.allocations.length > before.allocations.length, "appended allocation");
  expect(loan.allocations).toHaveLength(before.allocations.length + 1);
  expect(loan.allocations.slice(0, before.allocations.length)).toEqual(before.allocations);
  const added = loan.allocations[loan.allocations.length - 1];
  expect(added.effectivePeriod).toBe(NEXT);
  expect(added.memberIds).toEqual([fx.memberId("Ravi")]);
  expect(added.approvedBy).toBe(DEMO_UID);
  expect(typeof added.approvedAtMs).toBe("number");
  expect(added.note).toBe("Sita opted out from next month");
  expect(loan.schedule).toEqual(before.schedule);
  expect(loan.totals).toEqual(before.totals);
  expect(await allAccountBalances()).toEqual(balancesBefore);
});

test("GL-MT-011: this month still splits between both members; the groups stay separate", async () => {
  await expect(duesRow(page, "Ravi", "Not paid").first()).toBeVisible();
  await expect(duesRow(page, "Sita", "Not paid").first()).toBeVisible();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  await expect(page.getByText("Scheduled for later")).toBeVisible();
  await expect(page.getByText("Earlier", { exact: true })).toHaveCount(0);
  // "Current" still shows both names with this month's installment line.
  await expect(page.getByText(`Equal share of principal · `).first()).toBeVisible();
});

test("a further change can only start after the one already scheduled", async () => {
  await page.getByRole("button", { name: "Propose an allocation change" }).click();
  const sheet = topSheet(page);
  await expect(sheet.getByText(monthLabel(shiftPeriod(NEXT, 1)), { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Previous month" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
});
