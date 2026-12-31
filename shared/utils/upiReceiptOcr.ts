/**
 * SPENDLY-807: shared contract for the Gemini receipt OCR function.
 *
 * Gemini is a spendable credential (SPENDLY-24). The client never sees the
 * key: it POSTs `{ image, mimeType }` with a Firebase ID token to
 * `netlify/functions/upi-receipt-ocr.ts`, which calls Google. Prompt and
 * response validation live here so `npm test` proves them without Gemini.
 *
 * Only a screenshot goes through Gemini. Shared text is parsed on-device by
 * `shared/utils/upiImport` and never leaves the phone.
 */

import { isValidDateKey } from "./dates";
import { roundMoney } from "./money";
import type { ImportDirection, ImportedTransaction, ImportStatus, ImportWarning, UpiPaymentApp } from "./upiImport/types";
import { UPI_PAYMENT_APPS } from "./upiImport/types";

/**
 * Verified against Google's model list on 2026-12-31 (device QA, SPENDLY-809):
 * `gemini-2.5-flash` (nutrition-ai's model) is "no longer available to new
 * users" and returns 404; Google recommends this one. It read the sample
 * receipt correctly in about 4 s, three times faster than gemini-3.5-flash.
 */
export const UPI_RECEIPT_OCR_MODEL = "gemini-3.5-flash-lite";

export const UPI_RECEIPT_OCR_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type UpiReceiptOcrImageType = (typeof UPI_RECEIPT_OCR_IMAGE_TYPES)[number];

/** Raw bytes the client may send after compression (Netlify's payload cap is 6 MB with base64 overhead). */
export const UPI_RECEIPT_OCR_MAX_BYTES = 3 * 1024 * 1024;
/** Base64 length the function accepts; a little above the byte cap after encoding. */
export const UPI_RECEIPT_OCR_MAX_BASE64_CHARS = Math.ceil((UPI_RECEIPT_OCR_MAX_BYTES * 4) / 3) + 16;
/** Below this the review screen asks the user to check every field. */
export const UPI_RECEIPT_OCR_LOW_CONFIDENCE = 0.6;
export const MAX_OCR_AMOUNT = 10_000_000;

export function upiReceiptOcrFunctionUrl(origin: string): string {
  const base = origin.replace(/\/$/, "");
  return base ? `${base}/.netlify/functions/upi-receipt-ocr` : "";
}

export function isSupportedOcrImageType(mimeType: unknown): mimeType is UpiReceiptOcrImageType {
  return typeof mimeType === "string" && (UPI_RECEIPT_OCR_IMAGE_TYPES as readonly string[]).includes(mimeType.toLowerCase());
}

/** Strict base64 (no data: prefix, no whitespace), within the size cap. */
export function isAcceptableBase64Image(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length < 64 || value.length > UPI_RECEIPT_OCR_MAX_BASE64_CHARS) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function buildUpiReceiptOcrPrompt(): string {
  return [
    "You are a financial transaction receipt extraction engine.",
    "Analyze the provided payment receipt image from an Indian UPI app (Google Pay, PhonePe, Paytm, BHIM, Amazon Pay or similar).",
    "Extract only information visibly supported by the receipt.",
    "Return valid JSON only, with exactly these keys:",
    "{",
    '  "amount": number or null,',
    '  "currency": "INR" or null,',
    '  "transaction_type": "expense" (money paid out) | "income" (money received) | null,',
    '  "merchant_name": string or null (the counterparty: merchant or person; never a UPI id),',
    '  "upi_id": string or null (the counterparty VPA such as name@bank),',
    '  "transaction_id": string or null (the UPI-level reference: UPI transaction id, UPI ref no, UTR or RRN. When both a UTR and an app transaction id like T2612... are shown, return the UTR; never an order id),',
    '  "transaction_date": "YYYY-MM-DD" or null,',
    '  "transaction_time": "HH:MM" 24-hour or null,',
    '  "payment_app": "google_pay" | "phonepe" | "paytm" | "bhim" | "amazon_pay" | "whatsapp" | "cred" | "slice" | "super_money" | "pop" | "navi" | "unknown",',
    '  "transaction_status": "success" | "failed" | "pending" | "unknown",',
    '  "paid_from": string or null (the payer side exactly as printed under "Debited from", "Paid by", "From" or "Paid using": bank or app name plus the masked account or card number, e.g. "slice XXXX5365", "HDFC Bank ****1234", "ICICI Credit Card ending 9876"),',
    '  "note": string or null (the sender remark, if printed),',
    '  "confidence": number between 0 and 1',
    "}",
    "Rules:",
    "1. Do not guess missing information. Use null for anything not visible.",
    "2. Do not interpret a failed, declined or pending transaction as a completed payment: set transaction_status accordingly.",
    "3. Do not treat promotional amounts, cashback, rewards, coupons, savings or account balances as the transaction amount.",
    "4. If multiple amounts are visible, identify the actual transaction amount from the receipt context (the amount paid or received).",
    "5. Dates are printed day-first in India (30/12/2026 is 30 December 2026).",
    "6. Return ONLY the JSON object: no markdown, no backticks, no explanation.",
  ].join("\n");
}

/** The raw shape Gemini is asked for. Every field is optional on input and validated here. */
export interface UpiReceiptOcrRaw {
  amount?: unknown;
  currency?: unknown;
  transaction_type?: unknown;
  merchant_name?: unknown;
  upi_id?: unknown;
  transaction_id?: unknown;
  transaction_date?: unknown;
  transaction_time?: unknown;
  payment_app?: unknown;
  transaction_status?: unknown;
  paid_from?: unknown;
  note?: unknown;
  confidence?: unknown;
}

/** What the function returns to the app: the validated fields plus the model's confidence. */
export interface UpiReceiptOcrResult {
  amount: number | null;
  direction: ImportDirection;
  merchantName: string | null;
  upiId: string | null;
  referenceId: string | null;
  date: string | null;
  time: string | null;
  paymentApp: UpiPaymentApp;
  status: ImportStatus;
  /** "slice XXXX5365" style payer line, for matching the Spendly account. */
  accountHint: string | null;
  note: string | null;
  confidence: number;
}

function cleanString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed || /^(null|none|n\/a|-)$/i.test(trimmed)) return null;
  return trimmed.slice(0, max);
}

function cleanAmount(value: unknown): number | null {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/[₹,\s]/g, "")) : NaN;
  if (!Number.isFinite(num) || num <= 0 || num > MAX_OCR_AMOUNT) return null;
  return roundMoney(num);
}

function cleanDirection(value: unknown): ImportDirection {
  if (value === "expense" || value === "debit" || value === "paid" || value === "sent") return "expense";
  if (value === "income" || value === "credit" || value === "received") return "income";
  return "unknown";
}

function cleanStatus(value: unknown): ImportStatus {
  if (typeof value !== "string") return "unknown";
  const lower = value.toLowerCase();
  if (/fail|declin|unsuccess|revers|refund|reject|cancel/.test(lower)) return "failed";
  if (/pend|process|progress|await/.test(lower)) return "pending";
  if (/success|complet|paid|done/.test(lower)) return "success";
  return "unknown";
}

function cleanApp(value: unknown): UpiPaymentApp {
  if (typeof value !== "string") return "unknown";
  const key = value.toLowerCase().replace(/[\s-]+/g, "_").replace("super.money", "super_money").replace("supermoney", "super_money");
  return (UPI_PAYMENT_APPS as readonly string[]).includes(key) ? (key as UpiPaymentApp) : "unknown";
}

function cleanDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (isValidDateKey(trimmed)) return trimmed;
  // Tolerate day-first slashes if the model ignored the format rule.
  const dayFirst = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dayFirst) {
    const key = `${dayFirst[3]}-${dayFirst[2].padStart(2, "0")}-${dayFirst[1].padStart(2, "0")}`;
    return isValidDateKey(key) ? key : null;
  }
  return null;
}

function cleanTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[3]?.toLowerCase();
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function cleanConfidence(value: unknown): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(num)) return 0;
  const scaled = num > 1 && num <= 100 ? num / 100 : num;
  return Math.min(1, Math.max(0, Math.round(scaled * 100) / 100));
}

function cleanUpiId(value: unknown): string | null {
  const text = cleanString(value, 80);
  if (!text) return null;
  // A dot-free handle: emails (name@gmail.com) are not VPAs.
  const match = text.match(/\b([a-z0-9][a-z0-9._-]{1,}@[a-z][a-z0-9]{1,})\b(?!\.[a-z])/i);
  return match ? match[1].toLowerCase() : null;
}

function cleanReference(value: unknown): string | null {
  const text = cleanString(value, 60);
  if (!text) return null;
  // Drop a label the model may have echoed ("UPI Ref No: 6360-1234-5678").
  const unlabelled = text.replace(/^(?:upi\s*)?(?:ref(?:erence)?|txn|transaction|utr|rrn)?\.?\s*(?:no\.?|id|number)?\s*[:#-]*\s*/i, "");
  const token = unlabelled.replace(/[^A-Za-z0-9]/g, "");
  return token.length >= 8 ? token.toUpperCase() : null;
}

/** Validates Gemini's JSON. Throws on text that is not a JSON object. */
export function parseUpiReceiptOcrResponse(rawText: string): UpiReceiptOcrResult {
  const cleaned = rawText.replace(/```json|```/g, "").trim();
  if (!cleaned) throw new Error("Empty OCR response.");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("OCR response is not JSON.");
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as UpiReceiptOcrRaw;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("OCR response is not an object.");
  return validateUpiReceiptOcrRaw(parsed);
}

export function validateUpiReceiptOcrRaw(raw: UpiReceiptOcrRaw): UpiReceiptOcrResult {
  const merchant = cleanString(raw.merchant_name, 80);
  return {
    amount: cleanAmount(raw.amount),
    direction: cleanDirection(raw.transaction_type),
    // A VPA handed back as the merchant is not a name.
    merchantName: merchant && !/@/.test(merchant) ? merchant : null,
    upiId: cleanUpiId(raw.upi_id) ?? cleanUpiId(raw.merchant_name),
    referenceId: cleanReference(raw.transaction_id),
    date: cleanDate(raw.transaction_date),
    time: cleanTime(raw.transaction_time),
    paymentApp: cleanApp(raw.payment_app),
    status: cleanStatus(raw.transaction_status),
    accountHint: cleanString(raw.paid_from, 80),
    note: cleanString(raw.note, 140),
    confidence: cleanConfidence(raw.confidence),
  };
}

/** True when the result holds nothing a review screen could show. */
export function isEmptyOcrResult(result: UpiReceiptOcrResult): boolean {
  return result.amount === null && !result.merchantName && !result.referenceId && !result.upiId && result.date === null;
}

/** The OCR result in the same shape the text parser produces, for one review screen. */
export function ocrResultToImportedTransaction(result: UpiReceiptOcrResult, sourceLabel: string): ImportedTransaction {
  const warnings: ImportWarning[] = [];
  if (result.amount === null) warnings.push("no_amount");
  if (!result.merchantName) warnings.push("no_merchant");
  if (!result.referenceId) warnings.push("no_reference");
  if (!result.date) warnings.push("no_date");
  if (result.direction === "unknown") warnings.push("unknown_direction");
  if (result.status === "failed") warnings.push("failed_transaction");
  if (result.status === "pending") warnings.push("pending_transaction");
  if (result.confidence < UPI_RECEIPT_OCR_LOW_CONFIDENCE) warnings.push("low_confidence");
  return {
    amount: result.amount,
    currency: "INR",
    direction: result.direction,
    merchantName: result.merchantName,
    upiId: result.upiId,
    referenceId: result.referenceId,
    secondaryReferenceId: null,
    date: result.date,
    time: result.time,
    paymentApp: result.paymentApp,
    status: result.status,
    accountHint: result.accountHint,
    note: result.note,
    amountCandidates: result.amount === null ? [] : [result.amount],
    confidence: result.confidence,
    method: "ocr",
    sourceText: sourceLabel,
    warnings,
  };
}
