import { PARENT_CATEGORY_NAMES } from "../data/categoryTaxonomy";
import type { GoalV2Fields } from "./goal";

/** Top-level category names from the hierarchical taxonomy. */
export const CATEGORIES = PARENT_CATEGORY_NAMES;

/** @deprecated Prefer CATEGORIES; kept for older imports. */
export const LEGACY_FLAT_CATEGORIES = [
  "Food",
  "Rent",
  "Travel",
  "Shopping",
  "Utilities",
  "Entertainment",
  "Electrical",
  "Health",
  "Education",
  "Gifts",
  "Subscriptions",
  "Insurance",
  "Brother Related",
  "EMIS",
  "Other",
] as const;

export const INCOME_SOURCES = [
  "Salary",
  "Bonus",
  "Freelance",
  "Business Income",
  "Rental Income",
  "Interest",
  "Dividend",
  "Cashback",
  "Refund",
  "Reimbursement",
  "Gift Received",
  "Pension",
  "Government Benefit",
  "Investment Proceeds",
  "Other Income",
] as const;

export type CategoryKind = "category" | "subcategory";

export interface Category {
  id: string;
  name: string;
  /** Parent category for subcategories; null/undefined for top-level. */
  parentId?: string | null;
  kind?: CategoryKind;
  icon?: string;
  /** Hex or CSS color for UI accents. */
  color?: string;
  isDefault?: boolean;
  isArchived?: boolean;
  /** Soft-hide from pickers without deleting. */
  isHidden?: boolean;
  isFavorite?: boolean;
  sortOrder?: number;
  /** Stable taxonomy identity for default docs; expenses still store display names. */
  semanticKey?: string;
  createdAt?: unknown;
  /**
   * SPENDLY-753 — the `categoryNames`/`categorySubNames` lock key this doc
   * currently claims (parents use `nameKey`, subcategories `subNameKey`;
   * see shared/utils/categoryModel.ts). firestore.rules cross-checks it.
   */
  nameKey?: string;
  subNameKey?: string;
}

export interface AccountType {
  id: string;
  name: string;
  createdAt?: unknown;
}

/** Issuer / provider kind — stored separately from the user-facing label. */
export type InstitutionType =
  | "bank"
  | "nbfc"
  | "wallet"
  | "card_issuer"
  | "other";

/**
 * Canonical product type for matching. Does not replace `typeId`, which remains
 * the Firestore link to `users/{uid}/accountTypes`.
 */
export type CanonicalAccountTypeId =
  | "bank"
  | "credit_card"
  | "cash"
  | "wallet"
  | "other";

export type AutopayAmountMode = "total" | "minimum";

export interface Account {
  id: string;
  /** Legacy display label. Prefer `displayName` for new writes; keep in sync. */
  name: string;
  /** Firestore id of `users/{uid}/accountTypes/{id}`. */
  typeId: string;
  /** User-facing label only. */
  displayName?: string;
  /** Stable institution slug, e.g. `super_money`. */
  institutionId?: string;
  /** Institution display name, e.g. `Super Money`. */
  institutionName?: string;
  institutionType?: InstitutionType;
  /** Canonical product type derived from the linked account type. */
  accountTypeId?: CanonicalAccountTypeId;
  /** Last 4 digits of the account or card. */
  last4?: string;
  billGenerationDay?: number;
  creditLimit?: number;
  openingBalance?: number;
  /** Cash-only: physical note count by denomination. Informational — never feeds balance math. */
  cashDenominations?: Partial<Record<"500" | "200" | "100" | "50" | "20" | "10", number>>;
  balanceInitialized?: boolean;
  balanceAsOfDate?: string | null;
  
  // -- Materialized Account Summary Fields --
  currentBalance?: number;
  balanceAsOf?: string;
  balanceVersion?: number;
  balanceUpdatedAt?: unknown;
  balanceReconciliationStatus?: "healthy" | "needs_reconciliation";
  balanceLastRebuiltAt?: string;

  // -- Materialized Credit-Card Summary Fields --
  currentOutstanding?: number;
  statementDue?: number;
  unbilledSpend?: number;
  availableCredit?: number;
  paidThisCycle?: number;
  cashbackThisCycle?: number;
  oldestOpenRemaining?: number;
  oldestOpenBillId?: string;
  openCycleStart?: string;
  nextDueDate?: string;
  summaryAsOf?: string;
  summaryVersion?: number;
  summaryReconciliationStatus?: "healthy" | "needs_reconciliation";

  // -- SPENDLY-794: credit-card autopay (alerts only; nothing is auto-paid) --
  /** Bank account the card's autopay mandate debits. Null clears the link. */
  autopayFromAccountId?: string | null;
  /** What the mandate pays: the remaining total due or the minimum due. */
  autopayAmountMode?: AutopayAmountMode | null;
  /** Low-balance alert lead days for this card; missing/null uses the default. */
  autopayLeadDays?: number | null;

  // -- SPENDLY-801: daily interest crediting for eligible savings accounts --
  /** Only meaningful when the account's catalog type is savings_account/salary_account. */
  interestEnabled?: boolean;
  /** Annual rate, percent, e.g. 6 for 6%. Must be > 0 for the job to credit it. */
  annualInterestRate?: number;
  /** First day interest can accrue (ymd). No credit before this date. */
  interestEffectiveStartDate?: string;
  /** Job bookmark, analogous to Investment.lastInterestCreditedDate. Not client-write-guarded, same as that field. */
  lastInterestCreditedDate?: string | null;

  /** Legacy mask / last4 storage. Prefer `last4` for matching. */
  accountNumber?: string;
  color?: string;
  currency?: string;
  createdAt?: unknown;
}

export type AccountKind = "credit" | "bank" | "other";

/**
 * Sentinel `fromAccountId` for a card credit that no account funded.
 *
 * Balance math debits an account only when `fromAccountId` equals that
 * account's id (see `paymentsFromAccount` in shared/utils/accountBalance.ts),
 * so a sentinel reduces the card's liability without touching any bank
 * balance. `"external"` already worked this way for "I already paid this";
 * cashback needs its own id so the two never read as the same thing.
 */
export const CASHBACK_SOURCE_ID = "cashback";

/**
 * What kind of credit the provider gave back.
 *
 * `statement_credit` is money applied against the card statement — the common
 * case, and the one that must never be presented as a bill payment.
 * `reward` is a general reward/loyalty credit not tied to one purchase.
 */
export type CashbackKind = "statement_credit" | "reward";

/** How a cashback record entered the app, for the audit trail. */
export type CashbackSource = "manual" | "statement";

export type AccountPaymentSourceType = "account" | "external" | "cashback";

/**
 * Money credited to a credit card. Never an expense, and never income.
 *
 * Three shapes share this record because they all do the same thing to the
 * ledger — reduce what a card owes:
 *   - `sourceType: "account"`  a bill paid from a bank account (debits it)
 *   - `sourceType: "external"` a bill already paid outside the app
 *   - `sourceType: "cashback"` cashback / statement credit from the provider
 *
 * The cashback fields below are only meaningful on the third.
 */
export interface AccountPayment {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  note?: string;
  sourceType?: AccountPaymentSourceType;
  appliedCycleStart?: string;
  appliedCycleEnd?: string;
  /** Cashback only: statement credit vs general reward. */
  cashbackKind?: CashbackKind;
  /** Cashback only: the purchase this credit was given against, when known. */
  linkedExpenseId?: string;
  /** Cashback only: provider/statement reference for reconciliation. */
  providerRef?: string;
  /** Cashback only: how the record was entered. */
  cashbackSource?: CashbackSource;
  /**
   * Soft reversal. A voided row is ignored by the ledger but kept on file —
   * financial history is corrected with a reversal, never a delete.
   */
  voidedAt?: string;
  /** Why the row was voided, when the user gave a reason. */
  voidReason?: string;
  /** Statement this payment stamped (SPENDLY-30). */
  creditCardBillId?: string;
  /**
   * How much of `amount` this payment added to its bill's `amountPaid`
   * (SPENDLY-385). Can differ from `amount` — the stamp is capped at what the
   * statement still owed. Absent on payments recorded before it existed.
   */
  billAppliedAmount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** True when this record is cashback rather than a bill payment. */
export function isCashbackPayment(
  payment: Pick<AccountPayment, "sourceType">
): boolean {
  return payment.sourceType === "cashback";
}

export type AccountEntrySource =
  | "split_collection"
  | "split_spend"
  | "split_reversal"
  /** SPENDLY-678 Group Funds: money held for others, never income or an expense. */
  | "group_fund_contribution"
  | "group_fund_payout"
  | "group_fund_move"
  | "group_fund_reversal"
  /**
   * SPENDLY-801: a server-posted daily interest credit on a savings account.
   * Append-only; only the Admin SDK job may write it, never the client.
   */
  | "interest_credit";

/** Manual account adjustment entry for non-credit account tracking */
export interface AccountEntry {
  id: string;
  accountId: string;
  amount: number;
  direction: "credit" | "debit";
  date: string;
  note?: string;
  createdAt?: unknown;
  /** Present when this entry was posted by a collect-mode split. */
  linkedSplitId?: string;
  /** Present when this entry was posted by a Group Funds event (SPENDLY-678). */
  linkedGroupFundId?: string;
  linkedGroupFundEventId?: string;
  source?: AccountEntrySource;
  /** Set on `split_reversal` / `group_fund_reversal` rows that undo an earlier entry. */
  reversalOf?: string;
  /**
   * Shared with the Investment Cash row for a Demat ↔ bank transfer (SPENDLY-29).
   * Lets a reconciler pair both ledgers without deleting an orphan side.
   */
  transferId?: string;
  correlationId?: string;
}

/**
 * A record that an account was checked against its real statement (SPENDLY-87).
 *
 * Audit metadata, never money. Reconciling changes no balance: a disagreement
 * is corrected by an explicit `AccountEntry` the user chooses to record, and
 * `adjustmentEntryId` points at it when they did. Keeping the two separate is
 * the point — the reconciliation says what was found, the entry says what
 * somebody decided to do about it.
 */
export interface AccountReconciliation {
  id: string;
  accountId: string;
  /** Inclusive period the statement covered. */
  fromDate: string;
  toDate: string;
  /** What the user read off their real statement. */
  statementClosingBalance: number;
  /** Spendly's own closing balance for the same period, at the time of check. */
  ledgerClosingBalance: number;
  /** Statement minus ledger. Zero when the two agreed. */
  variance: number;
  status: "balanced" | "variance";
  matchedCount: number;
  /** On the statement, absent from Spendly. */
  missingCount: number;
  /** In Spendly, absent from the statement. */
  extraCount: number;
  note?: string;
  /** The account entry recorded to close the variance, when one was. */
  adjustmentEntryId?: string;
  createdAt?: unknown;
}

/**
 * A file stored against an account (SPENDLY-88).
 *
 * This is metadata only. The bytes live in the private `spendly-files` Supabase
 * bucket at `storagePath`, reachable only through a short-lived signed URL
 * minted by the `spendly-files` Edge Function. Nothing binary is ever written
 * to Firestore.
 *
 * Like a note, a document is non-financial: it carries no amount, and no
 * balance, statement or analytics figure is derived from one.
 */
export interface AccountDocument {
  id: string;
  accountId: string;
  /** The user's name for it, which need not match the uploaded file name. */
  name: string;
  note: string;
  /** Object key in the bucket. Never a URL -- URLs here expire. */
  storagePath: string;
  /** The picked file's own name, kept for display and for re-download. */
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /**
   * `pending` until the bytes land. Metadata is written first so a failed
   * upload leaves a visible row rather than an unreferenced object.
   */
  status: "pending" | "ready";
  uploadedAtMs?: number;
  uploadedAt?: unknown;
  updatedAtMs?: number;
  updatedAt?: unknown;
}

/**
 * A free-text note a user keeps against an account (SPENDLY-89).
 *
 * Non-financial by construction: it carries no amount, no date key and no
 * account entry reference, and lives outside the activity pipeline, so it can
 * never reach a balance, a statement or an analytics figure.
 */
export interface AccountNote {
  id: string;
  accountId: string;
  /** Either title or body may be empty, but never both. */
  title: string;
  body: string;
  pinned: boolean;
  /** Client clock, written for ordering a list the user is looking at now. */
  createdAtMs?: number;
  updatedAtMs?: number;
  /** Server clock, the authority for when this actually happened. */
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** A movement of money between two non-credit accounts. It is never income or an expense. */
export interface AccountTransfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  month?: string;
  note?: string;
  /** Present when a recurring transfer created this record. */
  subscriptionId?: string;
  recurringTransfer?: boolean;
  createdAt?: unknown;
}

export interface AccountActivity {
  id: string;
  date: string;
  /** Clock time when known (`09:35 AM`). Never invented for display. */
  time?: string;
  amount: number;
  type: "debit" | "credit";
  note?: string;
  category?: string;
  source?: string;
  linkedExpenseId?: string;
  linkedIncomeId?: string;
  linkedPaymentId?: string;
  linkedAccountEntryId?: string;
  linkedTransferId?: string;
  linkedBorrowingId?: string;
  linkedRepaymentId?: string;
  linkedReceivableId?: string;
  linkedReceivableRepaymentId?: string;
  isBillPayment?: boolean;
  /**
   * Cashback / statement credit from the card provider. Reduces what the card
   * owes, but it is not a bill payment and not income — presentation must keep
   * it distinct from both.
   */
  isCashback?: boolean;
  isManualEntry?: boolean;
  /**
   * SPENDLY-684: an entry posted by Group Funds (money held for others).
   * Pass-through, never income, an expense or a manual adjustment.
   */
  isGroupFund?: boolean;
  isTransfer?: boolean;
  /** Money received from a lender. A liability, never income. */
  isBorrowing?: boolean;
  /** Money paid back to a lender. Not an ordinary expense. */
  isLoanRepayment?: boolean;
  /** Money lent to someone. An asset conversion, never an expense. */
  isReceivable?: boolean;
  /** Collection against money lent. Never ordinary income. */
  isReceivableRepayment?: boolean;
  /**
   * SPENDLY-801: a server-posted daily interest credit on a savings account.
   * Never a manual entry; presentation must keep it distinct from both.
   */
  isInterestCredit?: boolean;
  counterpartyName?: string;
  runningBalance?: number;
}

export interface CategoryBudget {
  id: string;
  category: string;
  /** Optional leaf budget; when set, budget applies to Category › Subcategory. */
  subcategory?: string;
  amount: number;
  month: string;
  createdAt?: unknown;
}

/**
 * `users/{uid}/financialGoals/{id}` — the goal summary. The first six fields are
 * the original contract every consumer reads (optimizer, calendar, widget,
 * decision links); `deadline` is the optional target date ("" = none).
 * Save Goals (SPENDLY-606) adds only optional fields — see shared/types/goal.ts.
 */
export interface FinancialGoal extends GoalV2Fields {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  deadline?: string;
  createdAt?: unknown;
}

export interface CategorizationRule {
  id: string;
  keyword: string;
  category: string;
  subcategory?: string;
  createdAt?: unknown;
}

/**
 * SPENDLY-803 — one receipt photo on an expense. `id` is generated on the
 * device when the photo is picked and fixes the storage path, so a retried
 * upload overwrites the same object instead of adding a second one.
 */
export interface ExpenseAttachment {
  id: string;
  path: string;
  mimeType: "image/jpeg";
  sizeBytes: number;
  width: number;
  height: number;
  uploadedAtMs: number;
}

/** SPENDLY-808: how a row entered the ledger when it was not typed in. */
export type ImportSource = "upi_share";
export type ImportMethodKind = "text" | "ocr";

/** The provenance an import stamps on an expense or income. */
export interface ImportProvenance {
  importSource: ImportSource;
  importSourceApp: string;
  importMethod: ImportMethodKind;
  upiReferenceId?: string;
  upiId?: string;
}

export interface Expense {
  id?: string;
  amount: number;
  /** Parent category name (e.g. "Food"). */
  category: string;
  /** Subcategory name (e.g. "Groceries"). */
  subcategory?: string;
  /** Optional free-form tags. */
  tags?: string[];
  note: string;
  date: string;
  month: string;
  time?: string;
  accountId?: string;
  budgetGroupId?: string;
  splitId?: string; // ID of the split this expense belongs to
  tripId?: string | null; // ID of the trip this expense belongs to
  spaceId?: string | null; // ID of the spending space this expense belongs to
  vaultId?: string | null; // ID of the shared vault this expense belongs to
  subscriptionId?: string; // ID of the subscription that generated this expense
  isRecurring?: boolean;
  isAudited?: boolean;
  /** SPENDLY-106 — idempotent statement-import fingerprint. */
  statementImportFingerprint?: string;
  /** SPENDLY-106 — bill this import line was reconciled against. */
  creditCardBillId?: string;
  /** SPENDLY-106 — archived source document id when present. */
  accountDocumentId?: string;
  /**
   * SPENDLY-808 — "Share to Spendly" provenance. Set only on rows imported
   * from a shared UPI receipt; absent everywhere else.
   */
  importSource?: ImportSource;
  importSourceApp?: string;
  importMethod?: ImportMethodKind;
  /** UPI transaction id / UPI ref / UTR: the duplicate key for imports. */
  upiReferenceId?: string;
  /** Counterparty VPA, lower-cased. */
  upiId?: string;
  /** SPENDLY-803 — receipt photos; metadata only, the bytes live in spendly-files. */
  attachments?: ExpenseAttachment[];
  /**
   * Soft-delete (SPENDLY-38). A set value means the row is ignored by
   * balances, lists, trips, and auto-bills but kept for the audit trail.
   * ISO string, same shape as `AccountPayment.voidedAt`.
   */
  deletedAt?: string;
  deletedBy?: string;
  deletedReason?: string;
  updatedAt?: unknown;
  createdAt: unknown;
}

export interface Income {
  id?: string;
  amount: number;
  source: string;
  note: string;
  date: string;
  month: string;
  accountId?: string;
  time?: string;
  /** SPENDLY-808 — same import provenance as `Expense`. */
  importSource?: ImportSource;
  importSourceApp?: string;
  importMethod?: ImportMethodKind;
  upiReferenceId?: string;
  upiId?: string;
  /** Soft-delete (SPENDLY-38). Same meaning as `Expense.deletedAt`. */
  deletedAt?: string;
  deletedBy?: string;
  deletedReason?: string;
  updatedAt?: unknown;
  createdAt: unknown;
}

/**
 * Colours a user can pick for an account. Stored on the account (`color`),
 * so they are data, not theme styling: never retheme them. The first is the
 * default for a new account.
 */
export const ACCOUNT_COLORS = [
  "#4F46E5",
  "#2563EB",
  "#0D9488",
  "#16A34A",
  "#D97706",
  "#DC2626",
  "#9333EA",
  "#DB2777",
  "#475569",
] as const;

/** Marks drawn on an account colour (the selected swatch's check): every one is mid-to-dark. */
export const ACCOUNT_COLOR_INK = "#FFFFFF";
