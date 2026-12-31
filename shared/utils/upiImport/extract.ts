/**
 * SPENDLY-806: shared receipt text → `ImportedTransaction`.
 *
 * Order: detect the app, run its adapter for the anchors it knows, then fill
 * every empty field from the generic pass. Nothing is guessed: a field the
 * text does not state stays null and lands in `warnings`, which the review
 * screen turns into "check these details" and the save guard.
 */

import { detectPaymentApp, toLines } from "./common";
import { bhimParser } from "./parsers/bhimParser";
import { parseGeneric } from "./parsers/genericUpiParser";
import { googlePayParser } from "./parsers/googlePayParser";
import { paytmParser } from "./parsers/paytmParser";
import { phonePeParser } from "./parsers/phonePeParser";
import type { AdapterFields, ImportedTransaction, ImportWarning, UpiPaymentApp, UpiReceiptAdapter } from "./types";

export const UPI_RECEIPT_ADAPTERS: readonly UpiReceiptAdapter[] = [googlePayParser, phonePeParser, paytmParser, bhimParser];

/** Minimum text that can describe a transaction at all. */
export const MIN_RECEIPT_TEXT_CHARS = 6;

/** Looks like a UPI receipt at all: a rupee amount, a VPA, a reference or a pay verb. */
export function looksLikeUpiReceipt(text: string): boolean {
  if (!text || text.trim().length < MIN_RECEIPT_TEXT_CHARS) return false;
  return (
    /(?:₹|\bRs\.?|\bINR\b)\s*[0-9]/i.test(text) ||
    /\b[0-9]+(?:\.[0-9]{1,2})?\s*(?:₹|Rs\.?|INR)\b/i.test(text) ||
    /\bUPI\b|\bUTR\b/i.test(text) ||
    /\b[a-z0-9._-]{2,}@[a-z][a-z0-9]{1,}\b(?!\.[a-z])/i.test(text) ||
    /\b(?:paid to|received from|money sent|money received|payment to)\b/i.test(text)
  );
}

function pickAdapter(text: string): UpiReceiptAdapter | null {
  return UPI_RECEIPT_ADAPTERS.find((adapter) => adapter.detect(text)) ?? null;
}

function merge(base: AdapterFields, fallback: AdapterFields): AdapterFields {
  const out: AdapterFields = { ...fallback };
  for (const [key, value] of Object.entries(base) as Array<[keyof AdapterFields, unknown]>) {
    if (value !== undefined && value !== null && value !== "unknown") {
      (out as Record<string, unknown>)[key] = value;
    }
  }
  return out;
}

export function scoreConfidence(tx: Omit<ImportedTransaction, "confidence">, appDetected: boolean, ambiguousAmount: boolean): number {
  let score = 0.1;
  if (tx.amount !== null) score += ambiguousAmount ? 0.2 : 0.35;
  if (tx.merchantName) score += 0.15;
  if (tx.referenceId) score += 0.15;
  if (tx.date) score += 0.1;
  if (tx.direction !== "unknown") score += 0.1;
  if (appDetected) score += 0.05;
  return Math.min(1, Math.round(score * 100) / 100);
}

export function extractUpiTransaction(input: string): ImportedTransaction {
  const sourceText = (input ?? "").replace(/\u00a0/g, " ").trim();
  const lines = toLines(sourceText);
  const empty: ImportedTransaction = {
    amount: null,
    currency: "INR",
    direction: "unknown",
    merchantName: null,
    upiId: null,
    referenceId: null,
    secondaryReferenceId: null,
    date: null,
    time: null,
    paymentApp: "unknown",
    status: "unknown",
    accountHint: null,
    note: null,
    amountCandidates: [],
    confidence: 0,
    method: "text",
    sourceText,
    warnings: ["unsupported_text"],
  };
  if (!looksLikeUpiReceipt(sourceText)) return empty;

  const adapter = pickAdapter(sourceText);
  const generic = parseGeneric(sourceText, lines);
  const specific = adapter ? adapter.parse(sourceText, lines) : {};
  const fields = merge(specific, generic);
  const paymentApp: UpiPaymentApp = adapter ? adapter.app : detectPaymentApp(sourceText);

  const warnings: ImportWarning[] = [];
  const amount = fields.amount ?? null;
  const ambiguousAmount = amount !== null && generic.ambiguousAmount && specific.amount === undefined;
  if (amount === null) warnings.push("no_amount");
  else if (ambiguousAmount) warnings.push("ambiguous_amount");
  if (!fields.merchantName) warnings.push("no_merchant");
  if (!fields.referenceId) warnings.push("no_reference");
  if (!fields.date) warnings.push("no_date");
  const direction = fields.direction ?? "unknown";
  if (direction === "unknown") warnings.push("unknown_direction");
  const status = fields.status ?? "unknown";
  if (status === "failed") warnings.push("failed_transaction");
  if (status === "pending") warnings.push("pending_transaction");

  const candidates = generic.amountCandidates;
  if (amount !== null && !candidates.includes(amount)) candidates.unshift(amount);

  const tx: Omit<ImportedTransaction, "confidence"> = {
    amount,
    currency: "INR",
    direction,
    merchantName: fields.merchantName ?? null,
    upiId: fields.upiId ?? null,
    referenceId: fields.referenceId ?? null,
    secondaryReferenceId: fields.secondaryReferenceId ?? null,
    date: fields.date ?? null,
    time: fields.time ?? null,
    paymentApp,
    status,
    accountHint: fields.accountHint ?? null,
    note: fields.note ?? null,
    amountCandidates: candidates,
    method: "text",
    sourceText,
    warnings,
  };
  return { ...tx, confidence: scoreConfidence(tx, adapter !== null, ambiguousAmount) };
}

/** A receipt the review screen may offer to save as a completed transaction. */
export function canSaveImportedTransaction(tx: ImportedTransaction): boolean {
  return tx.amount !== null && tx.amount > 0 && tx.status !== "failed" && tx.direction !== "unknown";
}
