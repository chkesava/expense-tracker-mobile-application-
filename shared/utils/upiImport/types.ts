/**
 * SPENDLY-806: what Spendly extracts from a shared UPI receipt, before the
 * user reviews it. Every field is `null` when the receipt does not state it;
 * nothing here is ever guessed. The review screen (SPENDLY-809) turns this
 * into a `CreateExpenseInput` / `CreateIncomeInput` after the user confirms.
 */

export const UPI_PAYMENT_APPS = [
  "google_pay",
  "phonepe",
  "paytm",
  "bhim",
  "amazon_pay",
  "whatsapp",
  "cred",
  "slice",
  "super_money",
  "pop",
  "navi",
  "unknown",
] as const;
export type UpiPaymentApp = (typeof UPI_PAYMENT_APPS)[number];

/** Money out is an expense, money in is an income; unknown asks the user. */
export type ImportDirection = "expense" | "income" | "unknown";

/** Only `success` may be saved as a completed transaction. */
export type ImportStatus = "success" | "failed" | "pending" | "unknown";

export type ImportMethod = "text" | "ocr";

export type ImportWarning =
  | "unsupported_text"
  | "no_amount"
  | "ambiguous_amount"
  | "no_merchant"
  | "no_reference"
  | "no_date"
  | "unknown_direction"
  | "failed_transaction"
  | "pending_transaction"
  /** OCR only: the model's confidence is below UPI_RECEIPT_OCR_LOW_CONFIDENCE. */
  | "low_confidence";

export interface ImportedTransaction {
  /** Positive rupee amount, or null when the receipt states none. */
  amount: number | null;
  currency: "INR";
  direction: ImportDirection;
  /** Cleaned counterparty name (merchant or person). Never a VPA. */
  merchantName: string | null;
  /** Counterparty VPA, lower-cased, e.g. `swiggy@upi`. */
  upiId: string | null;
  /** UPI transaction id / UPI ref no / UTR: the strongest duplicate key. */
  referenceId: string | null;
  /** An app-level id (Google transaction id, Paytm order id) kept for display only. */
  secondaryReferenceId: string | null;
  /** YYYY-MM-DD, or null. */
  date: string | null;
  /** HH:mm (24h), or null. */
  time: string | null;
  paymentApp: UpiPaymentApp;
  status: ImportStatus;
  /** "HDFC Bank ****1234" style payer hint, for picking the account later. */
  accountHint: string | null;
  /** The sender's remark / note, when the receipt carries one. */
  note: string | null;
  /** Every rupee amount seen, so the user can pick another when ambiguous. */
  amountCandidates: number[];
  /** 0..1 heuristic, for the UI's "check these details" nudge only. */
  confidence: number;
  method: ImportMethod;
  sourceText: string;
  warnings: ImportWarning[];
}

/** What a provider adapter contributes; the extractor fills the rest generically. */
export type AdapterFields = Partial<
  Pick<
    ImportedTransaction,
    | "amount"
    | "direction"
    | "merchantName"
    | "upiId"
    | "referenceId"
    | "secondaryReferenceId"
    | "date"
    | "time"
    | "status"
    | "accountHint"
    | "note"
  >
>;

export interface UpiReceiptAdapter {
  app: UpiPaymentApp;
  /** True when the text carries this app's signature. */
  detect(text: string): boolean;
  /** App-specific anchors only; return nothing for what the generic pass handles better. */
  parse(text: string, lines: string[]): AdapterFields;
}
