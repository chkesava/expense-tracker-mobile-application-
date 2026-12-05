import type {
  Account,
  AccountActivity,
  AccountEntry,
  AccountPayment,
  AccountTransfer,
  Expense,
  Income,
} from "../types/expense";
import { CASHBACK_SOURCE_ID, isCashbackPayment } from "../types/expense";
import type { Borrowing, BorrowingRepayment } from "../types/borrowing";
import type {
  Receivable,
  ReceivableLend,
  ReceivableRepayment,
} from "../types/receivable";
import { postingSortMs, resolveActivityClockTime } from "./activityDisplay";
import { effectiveBalanceAsOfDate } from "./accountBaseline";
import { getAccountKind } from "./accountKind";
import { isGroupFundEntrySource } from "./groupFundModel";
import { isInterestCreditEntrySource } from "./accountEntrySources";
import {
  buildCreditCardLedger,
  oldestOpenStatement,
  type CardMovementInput,
  type LedgerBillSlice,
} from "./creditCardLedger";
import { parseLocalDate, todayDateKey } from "./dates";
import { baselineAwareBalanceDeltas } from "./ledgerAccountDeltas";
import { isActiveLedgerRow } from "./ledgerRow";
import { roundMoney } from "./money";

export { toLocalDateKey } from "./dates";
export { roundMoney } from "./money";

/**
 * A voided record is reversed, not deleted — it stays in Firestore for the
 * audit trail but must not move money anywhere it is read.
 */
function isLivePayment(payment: AccountPayment): boolean {
  return !payment.voidedAt;
}

function paymentsFromAccount(accountId: string, payments: AccountPayment[]) {
  return payments.filter((p) => p.fromAccountId === accountId && isLivePayment(p));
}

function paymentsToAccount(accountId: string, payments: AccountPayment[]) {
  return payments.filter((p) => p.toAccountId === accountId && isLivePayment(p));
}

function getPaymentCounterpartyName(
  payment: AccountPayment,
  direction: "incoming" | "outgoing",
  accountNameById?: Record<string, string>
): string {
  // Checked before "external": cashback is also account-less, but calling it
  // "Already paid" would tell the user they settled a bill they never did.
  if (isCashbackPayment(payment) || payment.fromAccountId === CASHBACK_SOURCE_ID) {
    return "Cashback";
  }
  if (payment.sourceType === "external" || payment.fromAccountId === "external") {
    return "Already paid";
  }
  if (direction === "outgoing") {
    return accountNameById?.[payment.toAccountId] ?? "Credit card";
  }
  return accountNameById?.[payment.fromAccountId] ?? "Bank account";
}

function entriesForAccount(accountId: string, entries: AccountEntry[]) {
  return entries.filter((e) => e.accountId === accountId);
}

function transfersFromAccount(accountId: string, transfers: AccountTransfer[]) {
  return transfers.filter((transfer) => transfer.fromAccountId === accountId);
}

function transfersToAccount(accountId: string, transfers: AccountTransfer[]) {
  return transfers.filter((transfer) => transfer.toAccountId === accountId);
}

function isOnOrAfter(date: string, baseline?: string): boolean {
  if (!baseline) return true;
  return date >= baseline;
}

/**
 * Borrowed money credited into this account. A liability, never income.
 *
 * Exported (SPENDLY-436) so rebuild/backfill scripts match borrowings to an
 * account the same way the balance replay does, instead of re-deriving (and
 * getting wrong) the relation field themselves.
 */
export function borrowingsCreditedTo(accountId: string, borrowings: Borrowing[]) {
  return borrowings.filter((b) => b.creditedAccountId === accountId);
}

/** Loan repayments paid out of this account. Not ordinary expenses. */
export function repaymentsPaidFrom(
  accountId: string,
  repayments: BorrowingRepayment[]
) {
  return repayments.filter((r) => r.paymentAccountId === accountId);
}

/** Money lent out of this account. An asset conversion, never an expense. */
export function receivablesPaidFrom(accountId: string, receivables: Receivable[]) {
  return receivables.filter((r) => r.sourceAccountId === accountId);
}

/** SPENDLY-792: later lends paid out of this account. */
export function receivableLendsPaidFrom(accountId: string, lends: ReceivableLend[]) {
  return lends.filter((l) => l.sourceAccountId === accountId);
}

/** Collections received into this account. Never ordinary income. */
export function receivableRepaymentsInto(
  accountId: string,
  repayments: ReceivableRepayment[]
) {
  return repayments.filter((r) => r.receivedAccountId === accountId);
}

/**
 * Two arguments, not three, is deliberate: every activity constructor below
 * stores `time: resolveActivityClockTime(row.time, row.createdAt)`, so
 * `createdAt` is already folded into `.time` and `postingSortMs` gives an
 * explicit time precedence over a `createdAt` argument anyway. Adding a third
 * argument here would change nothing — and `AccountActivity` has no `createdAt`
 * to pass. Do not "fix" this into inconsistency.
 */
function compareActivitiesChronologically(a: AccountActivity, b: AccountActivity) {
  const timeDiff = postingSortMs(a.date, a.time) - postingSortMs(b.date, b.time);
  if (timeDiff !== 0) return timeDiff;
  return a.id.localeCompare(b.id);
}

/**
 * SPENDLY-413: true when this non-credit account's balance depends on the
 * account's FULL expense/income history — i.e. it has no effective
 * `balanceAsOfDate` baseline to bound `computeBankBalance`'s replay. Used to
 * surface (not fix) the case where the ledger is only a staged recent page.
 */
export function accountNeedsFullLedgerHistory(
  account: Account,
  today: string = todayDateKey()
): boolean {
  return effectiveBalanceAsOfDate(account.balanceAsOfDate, [], today) === undefined;
}

/**
 * SPENDLY-620: whether the materialized figure the net-worth roll-up reads
 * (`currentBalance`, or `currentOutstanding` for a card) can be recorded as
 * history. Ledger completeness is irrelevant here — the roll-up never replays
 * the ledger — but a figure that is missing or flagged `needs_reconciliation`
 * (SPENDLY-436) is not yet the account's real balance.
 */
export function storedBalanceTrusted(account: Account, isCreditCard: boolean): boolean {
  if (
    account.balanceReconciliationStatus === "needs_reconciliation" ||
    account.summaryReconciliationStatus === "needs_reconciliation"
  ) {
    return false;
  }
  const value = isCreditCard ? account.currentOutstanding : account.currentBalance;
  return typeof value === "number" && Number.isFinite(value);
}

export function computeBankBalance(
  account: Account,
  expenses: Expense[],
  incomes: Income[],
  payments: AccountPayment[] = [],
  entries: AccountEntry[] = [],
  transfers: AccountTransfer[] = [],
  borrowings: Borrowing[] = [],
  borrowingRepayments: BorrowingRepayment[] = [],
  receivables: Receivable[] = [],
  receivableRepayments: ReceivableRepayment[] = [],
  today: string = todayDateKey(),
  receivableLends: ReceivableLend[] = []
): number {
  const opening = account.openingBalance ?? 0;
  const baseline = effectiveBalanceAsOfDate(
    account.balanceAsOfDate,
    [],
    today
  );
  const totalExpenses = expenses
    .filter(
      (e) =>
        isActiveLedgerRow(e) &&
        e.accountId === account.id &&
        isOnOrAfter(e.date, baseline)
    )
    .reduce((sum, e) => sum + e.amount, 0);
  const totalIncomes = incomes
    .filter(
      (i) =>
        isActiveLedgerRow(i) &&
        i.accountId === account.id &&
        isOnOrAfter(i.date, baseline)
    )
    .reduce((sum, i) => sum + i.amount, 0);
  const billPaymentsOut = paymentsFromAccount(account.id, payments)
    .filter((p) => isOnOrAfter(p.date, baseline))
    .reduce((sum, p) => sum + p.amount, 0);
  const manualAdjustments = entriesForAccount(account.id, entries).reduce(
    (sum, entry) =>
      isOnOrAfter(entry.date, baseline)
        ? sum + (entry.direction === "credit" ? entry.amount : -entry.amount)
        : sum,
    0
  );
  const transfersOut = transfersFromAccount(account.id, transfers)
    .filter((transfer) => isOnOrAfter(transfer.date, baseline))
    .reduce((sum, transfer) => sum + transfer.amount, 0);
  const transfersIn = transfersToAccount(account.id, transfers)
    .filter((transfer) => isOnOrAfter(transfer.date, baseline))
    .reduce((sum, transfer) => sum + transfer.amount, 0);
  const borrowedIn = borrowingsCreditedTo(account.id, borrowings)
    .filter((borrowing) => isOnOrAfter(borrowing.borrowedDate, baseline))
    .reduce((sum, borrowing) => sum + borrowing.principalAmount, 0);
  const repaymentsOut = repaymentsPaidFrom(account.id, borrowingRepayments)
    .filter((repayment) => isOnOrAfter(repayment.date, baseline))
    .reduce((sum, repayment) => sum + repayment.amount, 0);
  const lentOut = receivablesPaidFrom(account.id, receivables)
    .filter((receivable) => isOnOrAfter(receivable.lentDate, baseline))
    .reduce((sum, receivable) => sum + receivable.originalAmount, 0);
  const lentMoreOut = receivableLendsPaidFrom(account.id, receivableLends)
    .filter((lend) => isOnOrAfter(lend.date, baseline))
    .reduce((sum, lend) => sum + lend.amount, 0);
  const collectionsIn = receivableRepaymentsInto(
    account.id,
    receivableRepayments
  )
    .filter((repayment) => isOnOrAfter(repayment.date, baseline))
    .reduce((sum, repayment) => sum + repayment.amount, 0);
  return roundMoney(
    opening +
    totalIncomes -
    totalExpenses -
    billPaymentsOut +
    manualAdjustments -
    transfersOut +
    transfersIn +
    borrowedIn -
    repaymentsOut -
    lentOut -
    lentMoreOut +
    collectionsIn
  );
}

/** Fields needed to keep an unpaid statement in card used / liabilities. */
export type OpenCreditBillSlice = LedgerBillSlice;

/**
 * What is still owed on a card. Thin wrapper over {@link buildCreditCardLedger}:
 * `usedThisCycle` is unbilled spend only, `statementDue` is what closed
 * statements still owe, and `outstanding` is the sum of the two.
 */
export function computeOutstandingCredit(
  account: Account,
  expenses: Expense[],
  payments: AccountPayment[] = [],
  bills: OpenCreditBillSlice[] = [],
  today: string = todayDateKey(),
  /** SPENDLY-497: refunds, transfers and adjustments on the card. */
  movements?: CardMovementInput
): {
  unpaidBills: number;
  statementDue: number;
  unbilledSpend: number;
  /** Spend a cancelled statement covered — owed, but not this-cycle spend. */
  cancelledSpend: number;
  outstanding: number;
  totalOutstanding: number;
  /** SPENDLY-497: credit the ledger set aside; see `CreditCardLedger.unappliedCredit`. */
  unappliedCredit: number;
  availableCredit: number;
  usedThisCycle: number;
  /** Money the user actually paid this cycle. Excludes cashback. */
  paidThisCycle: number;
  /** Provider cashback credited this cycle. Not money the user paid. */
  cashbackThisCycle: number;
  oldestOpenRemaining: number;
  oldestOpenBillId?: string;
  nextResetDate: Date;
  daysRemaining: number;
  openCycleStart: string;
} {
  const ledger = buildCreditCardLedger({
    account,
    expenses,
    payments,
    bills,
    today,
    movements,
  });
  const oldest = oldestOpenStatement(ledger);
  // Cashback settles the card too, but it is not money the user paid — summing
  // the two together would credit the user for spending they never did.
  const cycleCredits = payments.filter(
    (payment) =>
      payment.toAccountId === account.id &&
      !payment.voidedAt &&
      payment.date >= ledger.openCycle.start &&
      payment.date <= ledger.openCycle.end
  );
  const paidThisCycle = roundMoney(
    cycleCredits
      .filter((payment) => !isCashbackPayment(payment))
      .reduce((sum, payment) => sum + payment.amount, 0)
  );
  const cashbackThisCycle = roundMoney(
    cycleCredits
      .filter((payment) => isCashbackPayment(payment))
      .reduce((sum, payment) => sum + payment.amount, 0)
  );

  return {
    unpaidBills: ledger.statementDue,
    statementDue: ledger.statementDue,
    unbilledSpend: ledger.unbilledSpend,
    cancelledSpend: ledger.cancelledSpend,
    outstanding: ledger.totalOutstanding,
    totalOutstanding: ledger.totalOutstanding,
    unappliedCredit: ledger.unappliedCredit,
    availableCredit: ledger.availableCredit,
    usedThisCycle: ledger.unbilledSpend,
    paidThisCycle,
    cashbackThisCycle,
    oldestOpenRemaining: oldest?.remaining ?? 0,
    oldestOpenBillId: oldest?.billId,
    nextResetDate: parseLocalDate(ledger.openCycle.end),
    daysRemaining: ledger.openCycle.daysRemaining,
    openCycleStart: ledger.openCycle.start,
  };
}

export type CreditBillStatus = "unpaid" | "partiallyPaid" | "paid" | "cancelled";

export interface CreditBillSummary {
  id: string;
  accountId: string;
  billId?: string;
  cycleStart: Date;
  cycleEnd: Date;
  statementDate: string;
  dueDate: string;
  billedAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  status: CreditBillStatus;
  /** True when a stored statement document backs this cycle. */
  hasStatement: boolean;
  /**
   * How much of `paidAmount` came from provider cashback rather than money the
   * user paid. A statement settled this way is not a bill the user paid, and
   * the history must not claim it was.
   */
  cashbackApplied: number;
}

/**
 * Closed statement history, newest first, derived from the same ledger the
 * hero uses — so a cycle can never show more paid than billed and a payment
 * can never appear in two cycles.
 */
export function getCreditBillHistory(
  account: Account,
  expenses: Expense[],
  payments: AccountPayment[] = [],
  cycles = 6,
  bills: OpenCreditBillSlice[] = [],
  today: string = todayDateKey()
): CreditBillSummary[] {
  const ledger = buildCreditCardLedger({
    account,
    expenses,
    payments,
    bills,
    today,
    cycles,
  });

  const cashbackAmountById = new Map(
    payments
      .filter((payment) => isCashbackPayment(payment) && !payment.voidedAt)
      .map((payment) => [payment.id, payment.amount])
  );

  return ledger.statements
    .filter(
      (statement) =>
        statement.billed > 0 || statement.paid > 0 || Boolean(statement.billId)
    )
    .slice(0, cycles)
    .map((statement) => ({
      id: statement.billId || `${account.id}-${statement.statementDate}`,
      accountId: account.id,
      billId: statement.billId,
      cycleStart: parseLocalDate(statement.periodStart),
      cycleEnd: parseLocalDate(statement.periodEnd),
      statementDate: statement.statementDate,
      dueDate: statement.dueDate,
      billedAmount: statement.billed,
      paidAmount: statement.paid,
      outstandingAmount: statement.remaining,
      status: statement.status,
      hasStatement: Boolean(statement.billId),
      // Allocation can only credit a statement up to what it was billed, so
      // cap the total here too rather than reporting more cashback than the
      // statement could absorb.
      cashbackApplied: roundMoney(
        Math.min(
          statement.paid,
          statement.paymentIds.reduce(
            (sum, id) => sum + (cashbackAmountById.get(id) ?? 0),
            0
          )
        )
      ),
    }));
}

export function buildAccountActivities(
  account: Account,
  typeName: string,
  expenses: Expense[],
  incomes: Income[],
  payments: AccountPayment[] = [],
  entries: AccountEntry[] = [],
  transfers: AccountTransfer[] = [],
  accountNameById?: Record<string, string>,
  liabilities?: {
    borrowings?: Borrowing[];
    borrowingRepayments?: BorrowingRepayment[];
  },
  receivableFlows?: {
    receivables?: Receivable[];
    receivableRepayments?: ReceivableRepayment[];
    /** SPENDLY-792 */
    receivableLends?: ReceivableLend[];
  },
  options: AccountActivityOptions = {}
): AccountActivity[] {
  // Never hide ledger rows. A "balance as of" date only affects the running
  // header balance (via computeBankBalance), not whether history is listed.
  const kind = getAccountKind(typeName);

  const accountExpenses = expenses.filter(
    (e) => isActiveLedgerRow(e) && e.accountId === account.id
  );
  const accountIncomes = incomes.filter(
    (i) => isActiveLedgerRow(i) && i.accountId === account.id
  );
  const accountEntries = entriesForAccount(account.id, entries);

  const outgoingPayments = paymentsFromAccount(account.id, payments);
  const incomingPayments = paymentsToAccount(account.id, payments);
  const outgoingTransfers = transfersFromAccount(account.id, transfers);
  const incomingTransfers = transfersToAccount(account.id, transfers);
  const incomingBorrowings = borrowingsCreditedTo(
    account.id,
    liabilities?.borrowings ?? []
  );
  const outgoingRepayments = repaymentsPaidFrom(
    account.id,
    liabilities?.borrowingRepayments ?? []
  );
  const outgoingLends = receivablesPaidFrom(
    account.id,
    receivableFlows?.receivables ?? []
  );
  const outgoingLendsMore = receivableLendsPaidFrom(
    account.id,
    receivableFlows?.receivableLends ?? []
  );
  const personNameByReceivable = new Map(
    (receivableFlows?.receivables ?? []).map((r) => [r.id, r.personName])
  );
  const incomingCollections = receivableRepaymentsInto(
    account.id,
    receivableFlows?.receivableRepayments ?? []
  );

  const activities: AccountActivity[] = [
    ...accountExpenses.map((e, idx) => ({
      id: e.id ?? `expense-${e.date}-${idx}`,
      date: e.date,
      time: resolveActivityClockTime(e.time, e.createdAt),
      amount: e.amount,
      type: "debit" as const,
      note: e.note,
      category: e.category,
      linkedExpenseId: e.id,
    })),
    ...accountIncomes.map((i, idx) => ({
      id: i.id ?? `income-${i.date}-${idx}`,
      date: i.date,
      time: resolveActivityClockTime(i.time, i.createdAt),
      amount: i.amount,
      type: "credit" as const,
      note: i.note,
      source: i.source,
      linkedIncomeId: i.id,
    })),
    ...accountEntries.map((entry) => {
      const interestCredit = isInterestCreditEntrySource(entry.source);
      return {
        id: `entry-${entry.id}`,
        date: entry.date,
        time: resolveActivityClockTime(undefined, entry.createdAt),
        amount: entry.amount,
        type: entry.direction,
        note:
          entry.note ||
          (interestCredit
            ? "Interest credit"
            : entry.direction === "credit" ? "Manual funds added" : "Manual account debit"),
        linkedAccountEntryId: entry.id,
        isManualEntry:
          !entry.linkedSplitId && !isGroupFundEntrySource(entry.source) && !interestCredit,
        isGroupFund: isGroupFundEntrySource(entry.source) || undefined,
        isInterestCredit: interestCredit || undefined,
      };
    }),
    ...outgoingPayments.map((p) => ({
      id: p.id,
      date: p.date,
      time: resolveActivityClockTime(undefined, p.createdAt),
      amount: p.amount,
      type: "debit" as const,
      note: p.note || "Credit card bill payment",
      isBillPayment: true,
      linkedPaymentId: p.id,
      counterpartyName: getPaymentCounterpartyName(p, "outgoing", accountNameById),
    })),
    ...(kind === "credit"
      ? incomingPayments.map((p) => {
          // Cashback reduces the card like a payment does, but it is a reward
          // from the provider — never label it as a bill the user settled.
          const cashback = isCashbackPayment(p);
          return {
            id: `payment-in-${p.id}`,
            date: p.date,
            time: resolveActivityClockTime(undefined, p.createdAt),
            amount: p.amount,
            type: "credit" as const,
            note: p.note || (cashback ? "Cashback received" : "Bill payment received"),
            isBillPayment: !cashback,
            isCashback: cashback,
            linkedPaymentId: p.id,
            counterpartyName: getPaymentCounterpartyName(p, "incoming", accountNameById),
          };
        })
      : []),
    ...outgoingTransfers.map((transfer) => ({
      id: `transfer-out-${transfer.id}`,
      date: transfer.date,
      time: resolveActivityClockTime(undefined, transfer.createdAt),
      amount: transfer.amount,
      type: "debit" as const,
      note: transfer.note || "Transfer to account",
      linkedTransferId: transfer.id,
      isTransfer: true,
      counterpartyName: accountNameById?.[transfer.toAccountId] ?? "Account",
    })),
    ...incomingTransfers.map((transfer) => ({
      id: `transfer-in-${transfer.id}`,
      date: transfer.date,
      time: resolveActivityClockTime(undefined, transfer.createdAt),
      amount: transfer.amount,
      type: "credit" as const,
      note: transfer.note || "Transfer from account",
      linkedTransferId: transfer.id,
      isTransfer: true,
      counterpartyName: accountNameById?.[transfer.fromAccountId] ?? "Account",
    })),
    ...incomingBorrowings.map((borrowing, idx) => ({
      id: `borrowing-in-${borrowing.id ?? idx}`,
      date: borrowing.borrowedDate,
      time: resolveActivityClockTime(undefined, borrowing.createdAt),
      amount: borrowing.principalAmount,
      type: "credit" as const,
      note: borrowing.note || "Money borrowed",
      linkedBorrowingId: borrowing.id,
      isBorrowing: true,
      counterpartyName: borrowing.lenderName,
    })),
    ...outgoingRepayments.map((repayment, idx) => ({
      id: `repayment-out-${repayment.id ?? idx}`,
      date: repayment.date,
      time: resolveActivityClockTime(undefined, repayment.createdAt),
      amount: repayment.amount,
      type: "debit" as const,
      note: repayment.note || "Loan repayment",
      linkedRepaymentId: repayment.id,
      linkedBorrowingId: repayment.borrowingId,
      isLoanRepayment: true,
    })),
    ...outgoingLends.map((receivable, idx) => ({
      id: `receivable-out-${receivable.id ?? idx}`,
      date: receivable.lentDate,
      time: resolveActivityClockTime(undefined, receivable.createdAt),
      amount: receivable.originalAmount,
      type: "debit" as const,
      note: receivable.note || receivable.purpose || "Money lent",
      linkedReceivableId: receivable.id,
      isReceivable: true,
      counterpartyName: receivable.personName,
    })),
    ...outgoingLendsMore.map((lend, idx) => ({
      id: `receivable-lend-out-${lend.id ?? idx}`,
      date: lend.date,
      time: resolveActivityClockTime(undefined, lend.createdAt),
      amount: lend.amount,
      type: "debit" as const,
      note: lend.note || "Money lent",
      linkedReceivableId: lend.receivableId,
      isReceivable: true,
      counterpartyName: personNameByReceivable.get(lend.receivableId),
    })),
    ...incomingCollections.map((repayment, idx) => ({
      id: `receivable-repay-in-${repayment.id ?? idx}`,
      date: repayment.date,
      time: resolveActivityClockTime(undefined, repayment.createdAt),
      amount: repayment.amount,
      type: "credit" as const,
      note: repayment.note || "Receivable repayment",
      linkedReceivableRepaymentId: repayment.id,
      linkedReceivableId: repayment.receivableId,
      isReceivableRepayment: true,
    })),
  ];

  const chronological = [...activities].sort(compareActivitiesChronologically);

  if (kind !== "credit") {
    // A saved balance snapshot is the new opening point for the account
    // balance. Keep older rows in the history for auditability, but do not
    // assign them a "Balance after" value: deriving one from the current
    // snapshot would be misleading and would not reconcile with the header.
    const baseline = effectiveBalanceAsOfDate(
      account.balanceAsOfDate,
      [],
      todayDateKey()
    );
    const anchor = storedBalanceAnchor(account);
    if (anchor !== undefined) {
      // SPENDLY-487: walk back from the materialized balance, so every loaded
      // row is right even when older ledger pages were never fetched. A
      // forward replay from `openingBalance` silently drops whatever spending
      // sits in the unloaded pages.
      // Below `loadedFrom` some rows may be missing (older pages not fetched),
      // so the walk stops there instead of guessing.
      const loadedFrom = options.ledgerComplete === false ? options.loadedFrom : undefined;
      let running = anchor;
      for (let i = chronological.length - 1; i >= 0; i -= 1) {
        const act = chronological[i];
        if (!isOnOrAfter(act.date, baseline)) break;
        if (loadedFrom && act.date <= loadedFrom) break;
        act.runningBalance = running;
        running = roundMoney(
          act.type === "debit" ? running + act.amount : running - act.amount
        );
      }
    } else if (options.ledgerComplete !== false) {
      // No trustworthy stored balance: replaying from the opening balance is
      // only correct over the full history.
      const opening = account.openingBalance ?? 0;
      let running = opening;
      for (const act of chronological) {
        if (!isOnOrAfter(act.date, baseline)) continue;
        if (act.type === "debit") running -= act.amount;
        else running += act.amount;
        running = roundMoney(running);
        act.runningBalance = running;
      }
    }
  }

  return chronological.reverse();
}

export interface AccountActivityOptions {
  /**
   * False while only the newest ledger pages are loaded. Running balances are
   * then taken only from the account's stored balance, never replayed from
   * the opening balance. Defaults to true.
   */
  ledgerComplete?: boolean;
  /**
   * With a partial ledger: the newest date at which loaded history may have
   * gaps (the latest of the oldest loaded expense / income dates). Rows on or
   * before it get no running balance. Ignored when `ledgerComplete`.
   */
  loadedFrom?: string;
}

/**
 * {@link AccountActivityOptions.loadedFrom} for a partially loaded ledger:
 * the latest of the oldest dates loaded in each collection that still has
 * older pages. Undefined when nothing is partial.
 */
export function partialLedgerBoundary(
  collections: { dates: readonly string[]; complete: boolean }[]
): string | undefined {
  let boundary: string | undefined;
  for (const { dates, complete } of collections) {
    if (complete || dates.length === 0) continue;
    let oldest = dates[0];
    for (const date of dates) if (date < oldest) oldest = date;
    if (!boundary || oldest > boundary) boundary = oldest;
  }
  return boundary;
}

/**
 * The materialized `currentBalance`, when it can be trusted as the balance
 * after the newest row: seeded (`balanceInitialized`) and not flagged for
 * reconciliation.
 */
function storedBalanceAnchor(account: Account): number | undefined {
  if (account.balanceInitialized !== true) return undefined;
  if (typeof account.currentBalance !== "number") return undefined;
  if (!Number.isFinite(account.currentBalance)) return undefined;
  if (
    account.balanceReconciliationStatus === "needs_reconciliation" ||
    account.summaryReconciliationStatus === "needs_reconciliation"
  ) {
    return undefined;
  }
  return account.currentBalance;
}

export interface BalancePreviewOptions {
  /**
   * False while only the newest ledger pages are loaded. Without a trusted
   * stored balance the preview is then hidden instead of replayed.
   * Defaults to true.
   */
  ledgerComplete?: boolean;
  /** The saved row being edited, as it is before this edit. */
  editing?: {
    kind: "expense" | "income";
    accountId?: string | null;
    amount: number;
    date: string;
  };
  /** The draft's posting date; defaults to `today`. */
  draftDate?: string;
  /** SPENDLY-792: later lends, for the replay when no stored balance exists. */
  receivableLends?: ReceivableLend[];
}

export function previewBalanceAfterTransaction(
  account: Account,
  typeName: string,
  expenses: Expense[],
  incomes: Income[],
  transactionType: "expense" | "income",
  amount: number,
  payments: AccountPayment[] = [],
  entries: AccountEntry[] = [],
  transfers: AccountTransfer[] = [],
  excludeId?: string,
  borrowings: Borrowing[] = [],
  borrowingRepayments: BorrowingRepayment[] = [],
  receivables: Receivable[] = [],
  receivableRepayments: ReceivableRepayment[] = [],
  bills: OpenCreditBillSlice[] = [],
  today: string = todayDateKey(),
  options: BalancePreviewOptions = {}
): number | null {
  const kind = getAccountKind(typeName);
  if (kind !== "credit") {
    // SPENDLY-584: start from the materialized balance the account screen
    // shows and apply the same delta the save writes (`journalBalanceOps`).
    // Replaying from `openingBalance` over the paged ledger drops every
    // unloaded older row and inflates the result.
    const anchor = storedBalanceAnchor(account);
    if (anchor !== undefined) {
      const sign = (k: "expense" | "income") => (k === "expense" ? -1 : 1);
      const editing = options.editing;
      const legs = [
        // The stored balance already holds the original row; the save
        // reverses it before applying the new amount.
        ...(editing && editing.accountId === account.id
          ? [{ accountId: account.id, amountDelta: -sign(editing.kind) * editing.amount, date: editing.date }]
          : []),
        {
          accountId: account.id,
          amountDelta: sign(transactionType) * amount,
          date: options.draftDate || today,
        },
      ];
      // SPENDLY-602: rows before the balance baseline don't move it.
      const delta = baselineAwareBalanceDeltas(
        legs,
        () => ({ isCreditCard: false, balanceAsOfDate: account.balanceAsOfDate }),
        today
      ).reduce((sum, d) => sum + d.amountDelta, 0);
      return roundMoney(anchor + delta);
    }
    // No trustworthy stored balance: a replay is only right over the full
    // history, so show nothing rather than a guess from a partial ledger.
    if (options.ledgerComplete === false) return null;

    const filteredExpenses = excludeId
      ? expenses.filter((e) => e.id !== excludeId)
      : expenses;
    const filteredIncomes = excludeId
      ? incomes.filter((i) => i.id !== excludeId)
      : incomes;
    let balance = computeBankBalance(
      account,
      filteredExpenses,
      filteredIncomes,
      payments,
      entries,
      transfers,
      borrowings,
      borrowingRepayments,
      receivables,
      receivableRepayments,
      today,
      options.receivableLends
    );
    if (transactionType === "expense") balance -= amount;
    else balance += amount;
    return roundMoney(balance);
  }
  if (kind === "credit" && transactionType === "expense" && account.billGenerationDay) {
    // An edited row is replaced by the draft, so it must not count twice.
    const { availableCredit } = computeOutstandingCredit(
      account,
      excludeId ? expenses.filter((e) => e.id !== excludeId) : expenses,
      payments,
      bills,
      today,
      { incomes, entries, transfers }
    );
    return roundMoney(availableCredit - amount);
  }
  return null;
}

export function previewBalanceAfterBillPayment(
  fromAccount: Account,
  expenses: Expense[],
  incomes: Income[],
  payments: AccountPayment[],
  entries: AccountEntry[],
  transfers: AccountTransfer[] = [],
  amount: number
): number {
  return roundMoney(
    computeBankBalance(fromAccount, expenses, incomes, payments, entries, transfers) - amount
  );
}
