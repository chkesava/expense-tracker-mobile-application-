import { AccountEntrySource } from "../types/expense";

/** SPENDLY-801: the one `accountEntries` source value the daily savings-interest job posts. */
export const INTEREST_CREDIT_SOURCE: AccountEntrySource = "interest_credit";

/** True for an `accountEntries` row posted by the savings-interest daily job. */
export function isInterestCreditEntrySource(source: unknown): boolean {
  return source === INTEREST_CREDIT_SOURCE;
}

/**
 * SPENDLY-801 follow-up: `savingsInterestDailyCore.ts`'s `eligible()` silently
 * skips any account whose rate is zero/blank or whose effective date is
 * unset — a deliberate, tested eligibility gate, not a bug. But turning the
 * "Daily interest crediting" switch on in `EditAccountModal` while leaving
 * either of those two fields empty saves an account that will never actually
 * be credited, with nothing telling the user why. This is the single source
 * of truth for that save-time guard, so the UI and its tests share one rule.
 * Returns a user-facing message, or null when the toggle is fine to save.
 */
export function savingsInterestToggleError(
  interestEnabled: boolean,
  rawAnnualInterestRate: string,
  interestEffectiveStartDate: string
): string | null {
  if (!interestEnabled) return null;
  const parsedRate = parseFloat(rawAnnualInterestRate);
  if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
    return "Enter an annual interest rate above 0 to turn on daily crediting";
  }
  if (!interestEffectiveStartDate.trim()) {
    return "Pick an effective start date to turn on daily crediting";
  }
  return null;
}
