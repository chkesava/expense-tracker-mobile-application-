import { AccountEntrySource } from "../types/expense";

/** SPENDLY-801: the one `accountEntries` source value the daily savings-interest job posts. */
export const INTEREST_CREDIT_SOURCE: AccountEntrySource = "interest_credit";

/** True for an `accountEntries` row posted by the savings-interest daily job. */
export function isInterestCreditEntrySource(source: unknown): boolean {
  return source === INTEREST_CREDIT_SOURCE;
}
