import { expect, test } from "@playwright/test";

import { createFund, signIn, uniqueName } from "../support/app";
import { getFund } from "../support/firestore";

/** Harness check: sign in, reach Group funds, create a fund, see "Start a loan". */
test("smoke: demo sign-in, group funds, create a fund", async ({ page }) => {
  await signIn(page);
  const name = uniqueName("Smoke");
  const fundId = await createFund(page, { name, purpose: "Loan repayment", members: ["Ravi", "Sita"] });
  const fund = await getFund(fundId);
  expect(fund.name).toBe(name);
  expect(fund.members.map((m: any) => m.name)).toEqual(["Ravi", "Sita"]);
  expect(fund.activeLoanId ?? null).toBeNull();
});
