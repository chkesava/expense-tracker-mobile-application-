/**
 * The net-worth roll-up — KAN-73.
 *
 * Lifted verbatim out of the `useMemo` in `hooks/useUnifiedNetWorth.ts`, which
 * `vitest.config.ts` never ran. It is the number on the dashboard for every
 * Spendly user, and KAN-71 changed it by adding `epfValue` to `totalAssets` —
 * so it is also the one place EPF altered existing Investment behaviour, and it
 * had no test at all.
 *
 * The hook keeps the listeners, the account-type map and the memo; this owns
 * the arithmetic.
 */

import type {
  Account,
  AccountEntry,
  AccountPayment,
  AccountTransfer,
  Expense,
  Income,
} from "@/shared/types/expense";
import type { Borrowing, BorrowingRepayment } from "@/shared/types/borrowing";
import type { Receivable, ReceivableRepayment } from "@/shared/types/receivable";
import type { Investment } from "@/shared/types/investment";
import type { Holding } from "@/shared/features/portfolio/types";
import {
  accountNeedsFullLedgerHistory,
  storedBalanceTrusted,
  type OpenCreditBillSlice,
} from "@/shared/utils/accountBalance";
import { getAccountKind } from "@/shared/utils/accountKind";
import { totalPortfolioValue } from "@/shared/utils/investmentInterest";

/** Only the part of a market quote the roll-up reads. */
export interface QuoteLike {
  currentPrice: number;
}

export interface NetWorthInputs {
  accounts: Account[];
  /** Account type id → type name. The kind is derived from the name. */
  typeMap: Map<string, string>;
  expenses: Expense[];
  incomes: Income[];
  payments: AccountPayment[];
  bills: OpenCreditBillSlice[];
  entries: AccountEntry[];
  transfers: AccountTransfer[];
  borrowings: Borrowing[];
  borrowingRepayments: BorrowingRepayment[];
  receivables: Receivable[];
  receivableRepayments: ReceivableRepayment[];
  /** `portfolio.totalOutstanding` from `useBorrowings` — a liability. */
  borrowingOutstanding: number;
  /**
   * `portfolio.totalOutstanding` from `useReceivables` — a non-cash asset.
   * Includes accrued interest since SPENDLY-160, which is what keeps it
   * symmetric with `borrowingOutstanding`: an equal lend and borrowing at the
   * same rate cancel out instead of drifting apart by the interest.
   */
  receivableOutstanding: number;
  investments: Investment[];
  holdings: Holding[];
  quotes: Map<string, QuoteLike>;
  /** Derived from the cash ledger, not the stored scalar (KAN-77). */
  investmentCashBalance: number;
  /** EPF across every establishment under the user's UAN (KAN-71). */
  epfValue: number;
  /** Credited EPF months not yet confirmed against a passbook. */
  epfUnreconciledCount: number;
  /**
   * SPENDLY-686: money the user holds for others in Group Funds (the funds'
   * stored `totals.held`). It sits in real accounts, so it is already inside
   * `liquidBankAssets`; it is subtracted here as a liability so personal net
   * worth excludes it. `null` = the funds couldn't be loaded: the totals then
   * leave it out and `groupFundsHeldUnknown` says so (never silently 0).
   * Omitted = the caller has no Group Funds input (treated as none).
   */
  groupFundHeld?: number | null;
  /**
   * Group Loan Phase 2.2: organiser advances the groups still owe the user
   * (`totalGroupLoanAdvancesOwed`: advanced − advanceRepaid from the loans'
   * stored totals). An asset, "Owed to you by group funds". Not inside
   * `liquidBankAssets` (the advance left the account when the bank was paid)
   * and not inside `groupFundHeld` (that already dropped back to what the
   * group holds), so it is counted exactly once. `null` = the loans couldn't
   * be loaded: left out and flagged. Omitted = no input (treated as none).
   * A group loan's own outstanding principal is never an input here: it is
   * the group's debt, not the user's.
   */
  groupFundAdvancesOwed?: number | null;
  /** `YYYY-MM-DD` in the user's configured timezone. */
  today: string;
  /**
   * SPENDLY-413: false while `expenses`/`incomes` is still the staged
   * first-paint page, not the whole ledger (SPENDLY-409/410). Used only to
   * flag `liquidBalanceMayBePartial` — never to gate the arithmetic itself.
   * Optional so other `NetWorthInputs` consumers (e.g. the runway feature)
   * are unaffected; omitting it is treated as "complete" (no flag raised).
   */
  expensesComplete?: boolean;
  incomesComplete?: boolean;
}

export interface NetWorthTotals {
  liquidBankAssets: number;
  investmentsValue: number;
  epfValue: number;
  epfUnreconciledCount: number;
  stocksHoldingsValue: number;
  stocksCashBalance: number;
  totalStocksValue: number;
  totalAssets: number;
  creditCardLiabilities: number;
  bankOverdraftLiabilities: number;
  borrowingLiabilities: number;
  /** SPENDLY-686: money held for others (Group Funds). Part of `totalLiabilities`. */
  groupFundLiabilities: number;
  /** SPENDLY-686: the Group Funds amount couldn't be loaded, so net worth may be overstated. */
  groupFundsHeldUnknown: boolean;
  /** Group Loan Phase 2.2: "Owed to you by group funds" (outstanding organiser advances). Part of `totalAssets`. */
  groupFundAdvanceAssets: number;
  /** Group Loan Phase 2.2: the advances couldn't be loaded, so net worth may be understated. */
  groupFundAdvancesUnknown: boolean;
  receivableAssets: number;
  totalLiabilities: number;
  totalNetWorth: number;
  /**
   * SPENDLY-413: true when at least one non-credit account has no effective
   * `balanceAsOfDate` baseline (so its balance depends on full ledger
   * history) while the in-memory ledger is only a staged page. The totals
   * above are NOT adjusted for this — it's a transparency flag, not a fix.
   */
  liquidBalanceMayBePartial: boolean;
  /**
   * SPENDLY-620: accounts whose stored balance (or card outstanding) is
   * missing or flagged `needs_reconciliation`, so the totals above may not be
   * real yet. Gates net-worth history, not the displayed figures.
   */
  untrustedBalanceAccounts: number;
  /** Names of those accounts, so the card can say which one to rebuild. */
  untrustedBalanceAccountNames: string[];
}

/**
 * SPENDLY-568: holdings that `composeNetWorth` values at their average buy
 * price because no live quote arrived. Same fallback test as the roll-up, so
 * a non-zero count means the stocks total is cost-based, not market-based.
 */
export function holdingsMissingQuote(
  holdings: readonly { yahooSymbol: string; quantity: number }[],
  quotes: ReadonlyMap<string, { currentPrice?: number | null }>
): number {
  return holdings.filter(
    (h) => h.quantity > 0 && quotes.get(h.yahooSymbol)?.currentPrice == null
  ).length;
}

export function composeNetWorth(inputs: NetWorthInputs): NetWorthTotals {
  const {
    accounts,
    typeMap,
    expenses,
    incomes,
    payments,
    bills,
    entries,
    transfers,
    borrowings,
    borrowingRepayments,
    receivables,
    receivableRepayments,
    borrowingOutstanding,
    receivableOutstanding,
    investments,
    holdings,
    quotes,
    investmentCashBalance,
    epfValue,
    epfUnreconciledCount,
    groupFundHeld = 0,
    groupFundAdvancesOwed = 0,
    today,
    expensesComplete = true,
    incomesComplete = true,
  } = inputs;

  let liquidBankAssets = 0;
  let bankOverdraftLiabilities = 0;
  let creditCardLiabilities = 0;
  let liquidBalanceMayBePartial = false;
  const untrustedBalanceAccountNames: string[] = [];

  accounts.forEach((a) => {
    const typeName = typeMap.get(a.typeId) || "";
    const kind = getAccountKind(typeName);
    if (!storedBalanceTrusted(a, kind === "credit")) untrustedBalanceAccountNames.push(a.name);

    if (kind === "credit") {
      creditCardLiabilities += a.currentOutstanding ?? 0;
    } else {
      if (
        (!expensesComplete || !incomesComplete) &&
        accountNeedsFullLedgerHistory(a, today)
      ) {
        liquidBalanceMayBePartial = true;
      }
      const bal = a.currentBalance ?? 0;
      if (bal > 0) {
        liquidBankAssets += bal;
      } else if (bal < 0) {
        bankOverdraftLiabilities += Math.abs(bal);
      }
    }
  });

  const investmentsValue = totalPortfolioValue(investments);

  let stocksHoldingsValue = 0;
  holdings.forEach((h) => {
    const livePrice = quotes.get(h.yahooSymbol)?.currentPrice ?? h.averageBuyPrice;
    stocksHoldingsValue += h.quantity * livePrice;
  });
  // Derived from the cash ledger, not the stored scalar — the scalar could still
  // be carrying money a holding purchase had already spent (KAN-77).
  const stocksCashBalance = investmentCashBalance;
  const totalStocksValue = stocksHoldingsValue + stocksCashBalance;

  // Borrowings are a liability; receivables are a non-cash asset that offsets
  // cash already debited when the money was lent.
  const borrowingLiabilities = borrowingOutstanding;
  const receivableAssets = receivableOutstanding;
  // SPENDLY-686: group money is in the account balances above but isn't the
  // user's; holding it is an obligation to the group. Never below zero.
  const groupFundsHeldUnknown = groupFundHeld === null;
  const groupFundLiabilities = Math.max(0, groupFundHeld ?? 0);
  // Group Loan Phase 2.2: an organiser advance is the user's money the group
  // spent on a bank repayment and owes back — a receivable, never below zero.
  const groupFundAdvancesUnknown = groupFundAdvancesOwed === null;
  const groupFundAdvanceAssets = Math.max(0, groupFundAdvancesOwed ?? 0);

  const totalLiabilities =
    creditCardLiabilities + bankOverdraftLiabilities + borrowingLiabilities + groupFundLiabilities;
  const totalAssets =
    liquidBankAssets + investmentsValue + totalStocksValue + receivableAssets + epfValue + groupFundAdvanceAssets;
  const totalNetWorth = totalAssets - totalLiabilities;

  return {
    liquidBankAssets,
    investmentsValue,
    epfValue,
    epfUnreconciledCount,
    stocksHoldingsValue,
    stocksCashBalance,
    totalStocksValue,
    totalAssets,
    creditCardLiabilities,
    bankOverdraftLiabilities,
    borrowingLiabilities,
    groupFundLiabilities,
    groupFundsHeldUnknown,
    groupFundAdvanceAssets,
    groupFundAdvancesUnknown,
    receivableAssets,
    liquidBalanceMayBePartial,
    untrustedBalanceAccounts: untrustedBalanceAccountNames.length,
    untrustedBalanceAccountNames,
    totalLiabilities,
    totalNetWorth,
  };
}

/**
 * SPENDLY-632: when the net-worth figures are still loading. The totals come
 * only from the stored account balances (and the secondary sources), so in
 * progressive mode the card waits for accounts and account types alone; the
 * ledger listeners feed only the `liquidBalanceMayBePartial` flag, which is
 * raised while they are incomplete. Non-progressive callers keep waiting on
 * everything, as before.
 */
export function netWorthLoading(input: {
  progressive: boolean;
  accountsLoading: boolean;
  ledgerLoading: boolean;
  secondaryLoading: boolean;
}): boolean {
  if (input.progressive) return input.accountsLoading;
  return input.accountsLoading || input.ledgerLoading || input.secondaryLoading;
}
