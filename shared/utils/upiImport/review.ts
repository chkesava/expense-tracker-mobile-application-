/**
 * SPENDLY-809: pure helpers behind the Review Transaction screen. They turn a
 * reviewed `ImportedTransaction` plus the user's choices into the exact
 * payloads `createExpense` / `createIncome` already accept, so the import
 * writes through the one ledger path and never a parallel one.
 */

import { DEFAULT_EXPENSE_CATEGORY, DEFAULT_EXPENSE_SUBCATEGORY } from "../../data/categoryTaxonomy";
import type { ImportProvenance } from "../../types/expense";
import { monthFromDateKey } from "../dates";
import { defaultAccountId } from "../categorySelection";
import type { ImportSuggestion } from "./suggest";
import type { ImportedTransaction, UpiPaymentApp } from "./types";

export const PAYMENT_APP_LABELS: Record<UpiPaymentApp, string> = {
  google_pay: "Google Pay",
  phonepe: "PhonePe",
  paytm: "Paytm",
  bhim: "BHIM",
  amazon_pay: "Amazon Pay",
  whatsapp: "WhatsApp Pay",
  cred: "CRED",
  slice: "slice",
  super_money: "super.money",
  pop: "POP",
  navi: "Navi",
  unknown: "UPI app",
};

/** Which part of a share the review screen reads first. */
export type ImportSourceKind = "text" | "image" | "pdf" | "none";

/**
 * Text wins when it is the receipt itself. PhonePe (device QA 2026-12-31)
 * shares the receipt as an image with a caption ("Paid using PhonePe UPI.
 * Explore the app now: https://phon.pe/download") that mentions UPI but holds
 * no figures, so a caption without an amount yields to the image.
 */
export function pickImportSource(
  shared: { text: string | null; files: Array<{ mimeType: string }> },
  looksLikeReceipt: (text: string) => boolean,
  textHasAmount?: (text: string) => boolean,
): ImportSourceKind {
  const hasImage = shared.files.some((f) => f.mimeType.toLowerCase().startsWith("image/"));
  if (shared.text && looksLikeReceipt(shared.text) && (!hasImage || !textHasAmount || textHasAmount(shared.text))) return "text";
  if (hasImage) return "image";
  if (shared.files.some((f) => f.mimeType.toLowerCase() === "application/pdf")) return "pdf";
  if (shared.text) return "text";
  return "none";
}

/** The note a saved row gets: the merchant, then the remark when there is one. */
export function importNote(tx: Pick<ImportedTransaction, "merchantName" | "note" | "upiId">, merchantName: string | null = tx.merchantName): string {
  const name = merchantName || tx.merchantName || tx.upiId || "UPI payment";
  return tx.note && tx.note !== name ? `${name} · ${tx.note}` : name;
}

export function importProvenance(tx: Pick<ImportedTransaction, "paymentApp" | "method" | "referenceId" | "upiId">): ImportProvenance {
  return {
    importSource: "upi_share",
    importSourceApp: tx.paymentApp,
    importMethod: tx.method,
    ...(tx.referenceId ? { upiReferenceId: tx.referenceId } : {}),
    ...(tx.upiId ? { upiId: tx.upiId } : {}),
  };
}

/**
 * Picks the account a receipt's "Paid by HDFC Bank ****1234" hint points at:
 * the last four digits must match, and the bank name helps when several
 * accounts share them. Falls back to the form's default account.
 */
export function matchAccountFromHint(
  hint: string | null,
  accounts: ReadonlyArray<{ id: string; name: string; last4?: string; institutionName?: string }>,
): string {
  const ids = accounts.map((a) => a.id);
  const fallback = defaultAccountId("", ids);
  if (!hint) return fallback;
  const last4 = hint.match(/(\d{4})\b(?!.*\d{4}\b)/)?.[1];
  if (!last4) return fallback;
  const byLast4 = accounts.filter((a) => a.last4 === last4 || a.name.includes(last4));
  if (byLast4.length === 1) return byLast4[0].id;
  if (byLast4.length > 1) {
    const words = hint.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && w !== "bank");
    const byBank = byLast4.find((a) => words.some((w) => `${a.name} ${a.institutionName ?? ""}`.toLowerCase().includes(w)));
    return (byBank ?? byLast4[0]).id;
  }
  return fallback;
}

export interface ReviewedImport {
  tx: ImportedTransaction;
  suggestion: ImportSuggestion;
  /** The user's picks on the review screen. */
  amount: number;
  direction: "expense" | "income";
  date: string;
  accountId: string;
  defaultCategory?: string;
}

export function buildImportExpenseInput(review: ReviewedImport) {
  const category = review.suggestion.category ?? review.defaultCategory ?? DEFAULT_EXPENSE_CATEGORY;
  const subcategory = review.suggestion.category ? review.suggestion.subcategory ?? "Other" : DEFAULT_EXPENSE_SUBCATEGORY;
  return {
    amount: review.amount,
    category,
    subcategory,
    date: review.date,
    month: monthFromDateKey(review.date),
    accountId: review.accountId || null,
    note: importNote(review.tx, review.suggestion.merchantName),
    tags: [] as string[],
    ...(review.tx.time ? { time: review.tx.time } : {}),
    provenance: importProvenance(review.tx),
  };
}

export function buildImportIncomeInput(review: ReviewedImport) {
  return {
    amount: review.amount,
    source: review.suggestion.incomeSource ?? "Other Income",
    date: review.date,
    month: monthFromDateKey(review.date),
    accountId: review.accountId || null,
    note: importNote(review.tx, review.suggestion.merchantName),
    ...(review.tx.time ? { time: review.tx.time } : {}),
    provenance: importProvenance(review.tx),
  };
}
