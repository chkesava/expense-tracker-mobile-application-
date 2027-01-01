import { expect, test, type Page } from "@playwright/test";

import { projectGroupLoan, solveGroupLoanTenure } from "../../shared/utils/groupLoanMath";
import { createFund, currentPeriod, field, fillLoanForm, gotoFund, gotoLoan, monthLabel, signIn, uniqueName } from "../support/app";
import { allAccountBalances, getFund, getLoan, waitForDoc } from "../support/firestore";

/**
 * GL-MT-001 (create a Group Loan) and GL-MT-002 (principal, rate, tenure and
 * the frozen amortization schedule), plus the "fixed monthly installment"
 * tenure mode. Expected figures come from the same pure projection the app
 * and the backend run (`projectGroupLoan`), never from a hardcoded number.
 */
test.describe.configure({ mode: "serial" });

const TERMS = { sanctioned: 120_000, interestBearing: 100_000, annualRatePct: 12, tenureMonths: 12 };
const PERIOD = currentPeriod();

let page: Page;
let fundId: string;
let fundName: string;
let balancesBefore: Record<string, number | null>;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signIn(page);
  fundName = uniqueName("Dokra QA");
  fundId = await createFund(page, { name: fundName, purpose: "Loan repayment", members: ["Ravi", "Sita"] });
  balancesBefore = await allAccountBalances();
});

test.afterAll(async () => {
  await page.close();
});

test("the form refuses to submit until the terms are complete", async () => {
  const sheet = await fillLoanForm(page, { name: "", sanctioned: TERMS.sanctioned, interestBearing: TERMS.interestBearing, annualRatePct: 12 });
  await expect(sheet.getByRole("button", { name: "Create loan" })).toBeDisabled();
  await expect(sheet.getByText("Fill in the terms above to see the installment and schedule.")).toBeVisible();
  await field(sheet, "Loan name *").fill("SBI Loan");
  // Still no tenure: the projection can't run, so the button stays off.
  await expect(sheet.getByRole("button", { name: "Create loan" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
});

test("fixed-installment mode works the tenure out from the agreed monthly amount", async () => {
  const installment = 42_000;
  const solved = solveGroupLoanTenure({ principal: TERMS.interestBearing, annualRatePct: TERMS.annualRatePct, installment });
  expect(solved.ok).toBe(true);
  const sheet = await fillLoanForm(page, { name: "SBI Loan", ...TERMS, tenureMonths: undefined, monthlyInstallment: installment });
  await expect(sheet.getByText(`≈ ${solved.ok ? solved.tenureMonths : 0} months`)).toBeVisible();
  await expect(sheet.getByText("Monthly installment", { exact: true })).toBeVisible();
  // Too small to cover a month's interest: the form says so, before any submit.
  await field(sheet, "Monthly installment (group total) *").fill("500");
  await expect(sheet.getByText(/doesn't cover a month's interest/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Create loan" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
});

test("GL-MT-001: creates the loan with the entered terms and a frozen 12-row schedule", async () => {
  await gotoFund(page, fundId);
  const sheet = await fillLoanForm(page, { name: "SBI Loan", ...TERMS, note: "QA pass" });
  const expected = projectGroupLoan({
    mode: "total",
    groupPrincipal: TERMS.sanctioned,
    interestBearingPrincipal: TERMS.interestBearing,
    participantCount: 2,
    annualRatePct: TERMS.annualRatePct,
    tenureMonths: TERMS.tenureMonths,
    firstPeriod: PERIOD,
  });
  if (!expected.ok) throw new Error(`projection refused: ${expected.issues.join(",")}`);
  await expect(sheet.getByText("Monthly installment", { exact: true })).toBeVisible();
  await expect(sheet.getByText(/^#1 · /)).toBeVisible();
  await expect(sheet.getByText("+6 more installments")).toBeVisible();
  await sheet.getByRole("button", { name: "Create loan" }).click();
  await expect(page.getByRole("button", { name: "View loan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start a loan" })).toHaveCount(0);

  // The sheet closes when the outbox accepts the write; the emulator may land it a beat later.
  const fund = await waitForDoc(async () => {
    const f = await getFund(fundId);
    return typeof f.activeLoanId === "string" ? f : undefined;
  }, "fund.activeLoanId after Create loan");
  const loan = await getLoan(fund.activeLoanId);
  expect(loan.name).toBe("SBI Loan");
  expect(loan.status).toBe("active");
  expect(loan.mode).toBe("total");
  expect(loan.sanctionedPrincipal).toBe(TERMS.sanctioned);
  expect(loan.interestBearingPrincipal).toBe(TERMS.interestBearing);
  expect(loan.annualRatePct).toBe(TERMS.annualRatePct);
  expect(loan.tenureMonths).toBe(TERMS.tenureMonths);
  expect(loan.firstPeriod).toBe(PERIOD);
  expect(loan.installment).toBe(expected.projection.installment);
  expect(loan.schedule).toHaveLength(12);
  expect(loan.schedule).toEqual(expected.projection.rows);
  expect(loan.totals).toMatchObject({ principalRepaid: 0, interestPaid: 0, outstanding: TERMS.interestBearing });
  expect(loan.allocations).toHaveLength(1);
  const memberIds = fund.members.map((m: any) => m.id).sort();
  expect([...loan.allocations[0].memberIds].sort()).toEqual(memberIds);
  expect(loan.allocations[0].effectivePeriod).toBe(PERIOD);
  // The loan's repayment purpose is the fund's own purpose, pinned to the loan.
  const purpose = fund.purposes.find((p: any) => p.id === loan.purposeId);
  expect(purpose?.loanId).toBe(loan.id ?? fund.activeLoanId);
  // Setting up a loan never moves personal money.
  expect(await allAccountBalances()).toEqual(balancesBefore);
});

test("GL-MT-002: the Loan screen shows the stored terms and every schedule row, consistent to the paisa", async () => {
  await gotoLoan(page, fundId);
  const fund = await getFund(fundId);
  const loan = await getLoan(fund.activeLoanId);
  await expect(page.getByText("Sanctioned principal", { exact: true })).toBeVisible();
  await expect(page.getByText("Interest-bearing principal", { exact: true })).toBeVisible();
  await expect(page.getByText(`${TERMS.annualRatePct}%`, { exact: true })).toBeVisible();
  await expect(page.getByText(`${TERMS.tenureMonths} months`, { exact: true })).toBeVisible();
  await expect(page.getByText("Outstanding (actual)", { exact: true })).toBeVisible();
  await expect(page.getByText("Active", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Projected amortization schedule")).toBeVisible();
  const rows = page.getByText(/^#\d+ · /);
  await expect(rows).toHaveCount(12);
  for (const row of loan.schedule) {
    await expect(page.getByText(`#${row.installment} · ${monthLabel(row.period)}`)).toBeVisible();
    // Stored rows are internally consistent: principal + interest = payment.
    expect(Math.round((row.principal + row.interest) * 100)).toBe(Math.round(row.payment * 100));
  }
  expect(loan.schedule[11].closing).toBe(0);
  expect(loan.schedule[0].opening).toBe(TERMS.interestBearing);
  await expect(page.getByText("Not yet disbursed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record bank disbursement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Close this loan" })).toHaveCount(0);
});

test("a fund with an active loan offers View loan, never a second Start a loan", async () => {
  await gotoFund(page, fundId);
  await expect(page.getByText("This fund's bank loan")).toBeVisible();
  await expect(page.getByRole("button", { name: "View loan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start a loan" })).toHaveCount(0);
  await page.getByRole("button", { name: "View loan" }).click();
  await expect(page).toHaveURL(new RegExp(`/group-funds/${fundId}/loan$`));
  await expect(page.getByText("Loan overview", { exact: true })).toBeVisible();
});
