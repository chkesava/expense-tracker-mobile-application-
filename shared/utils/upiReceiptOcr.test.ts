import { describe, expect, it } from "vitest";

import {
  buildUpiReceiptOcrPrompt,
  isAcceptableBase64Image,
  isEmptyOcrResult,
  isSupportedOcrImageType,
  ocrResultToImportedTransaction,
  parseUpiReceiptOcrResponse,
  UPI_RECEIPT_OCR_MAX_BASE64_CHARS,
  UPI_RECEIPT_OCR_MODEL,
  upiReceiptOcrFunctionUrl,
  validateUpiReceiptOcrRaw,
} from "./upiReceiptOcr";
import { NUTRITION_AI_MODEL } from "./nutritionAi";

describe("function url and model", () => {
  it("points at the Netlify function on the share host, or nowhere", () => {
    expect(upiReceiptOcrFunctionUrl("https://spendly-share.netlify.app/")).toBe("https://spendly-share.netlify.app/.netlify/functions/upi-receipt-ocr");
    expect(upiReceiptOcrFunctionUrl("")).toBe("");
  });

  it("names a model Google still serves to new keys (gemini-2.5-flash was retired for them on 2026-12-31)", () => {
    expect(UPI_RECEIPT_OCR_MODEL).toBe("gemini-3.5-flash-lite");
    expect(UPI_RECEIPT_OCR_MODEL).not.toBe(NUTRITION_AI_MODEL);
  });
});

describe("input validation", () => {
  it("accepts only JPEG, PNG and WebP", () => {
    expect(isSupportedOcrImageType("image/jpeg")).toBe(true);
    expect(isSupportedOcrImageType("IMAGE/PNG")).toBe(true);
    expect(isSupportedOcrImageType("image/webp")).toBe(true);
    expect(isSupportedOcrImageType("image/gif")).toBe(false);
    expect(isSupportedOcrImageType("application/pdf")).toBe(false);
    expect(isSupportedOcrImageType(undefined)).toBe(false);
  });

  it("accepts strict base64 within the size cap only", () => {
    const ok = "A".repeat(100);
    expect(isAcceptableBase64Image(ok)).toBe(true);
    expect(isAcceptableBase64Image(`${ok}==`)).toBe(true);
    expect(isAcceptableBase64Image("data:image/png;base64," + ok)).toBe(false);
    expect(isAcceptableBase64Image("short")).toBe(false);
    expect(isAcceptableBase64Image("A".repeat(UPI_RECEIPT_OCR_MAX_BASE64_CHARS + 1))).toBe(false);
    expect(isAcceptableBase64Image(42)).toBe(false);
  });
});

describe("prompt", () => {
  it("asks for JSON only, nulls for the unknown, and never a failed payment as success", () => {
    const prompt = buildUpiReceiptOcrPrompt();
    expect(prompt).toContain("Return valid JSON only");
    expect(prompt).toContain("Use null for anything not visible");
    expect(prompt).toContain("failed, declined or pending");
    expect(prompt).toContain("cashback");
    expect(prompt).toContain("day-first");
    expect(prompt).toContain('"confidence"');
  });
});

describe("parseUpiReceiptOcrResponse", () => {
  const sample = {
    amount: 450,
    currency: "INR",
    transaction_type: "expense",
    merchant_name: "Swiggy",
    upi_id: "swiggy@upi",
    transaction_id: "123456789012",
    transaction_date: "2026-12-30",
    transaction_time: null,
    payment_app: "Google Pay",
    transaction_status: "success",
    note: null,
    confidence: 0.96,
  };

  it("reads a markdown-wrapped JSON payload", () => {
    const result = parseUpiReceiptOcrResponse("```json\n" + JSON.stringify(sample) + "\n```");
    expect(result).toEqual({
      amount: 450,
      direction: "expense",
      merchantName: "Swiggy",
      upiId: "swiggy@upi",
      referenceId: "123456789012",
      date: "2026-12-30",
      time: null,
      paymentApp: "google_pay",
      status: "success",
      accountHint: null,
      note: null,
      confidence: 0.96,
    });
  });

  it("tolerates prose around the object but rejects non-JSON", () => {
    expect(parseUpiReceiptOcrResponse("Here you go: " + JSON.stringify(sample) + " Done.").amount).toBe(450);
    expect(() => parseUpiReceiptOcrResponse("")).toThrow();
    expect(() => parseUpiReceiptOcrResponse("I cannot read this image")).toThrow();
    expect(() => parseUpiReceiptOcrResponse("[1,2,3]")).toThrow();
  });

  it("never invents: bad or missing values become null or unknown", () => {
    const result = validateUpiReceiptOcrRaw({
      amount: "₹1,250.50",
      transaction_type: "credit",
      merchant_name: "null",
      upi_id: "ravi.kumar@gmail.com",
      transaction_id: "ref: 6360-1234-5678",
      transaction_date: "30/12/2026",
      transaction_time: "6:45 pm",
      payment_app: "PhonePe",
      transaction_status: "Payment Failed",
      paid_from: "slice XXXX5365",
      note: "  Airport  cab ",
      confidence: 87,
    });
    expect(result).toEqual({
      amount: 1250.5,
      direction: "income",
      merchantName: null,
      upiId: null,
      referenceId: "636012345678",
      date: "2026-12-30",
      time: "18:45",
      paymentApp: "phonepe",
      status: "failed",
      accountHint: "slice XXXX5365",
      note: "Airport cab",
      confidence: 0.87,
    });
  });

  it("rejects zero, negative, absurd amounts and impossible dates", () => {
    expect(validateUpiReceiptOcrRaw({ amount: 0 }).amount).toBeNull();
    expect(validateUpiReceiptOcrRaw({ amount: -5 }).amount).toBeNull();
    expect(validateUpiReceiptOcrRaw({ amount: 1e12 }).amount).toBeNull();
    expect(validateUpiReceiptOcrRaw({ transaction_date: "2026-02-31" }).date).toBeNull();
    expect(validateUpiReceiptOcrRaw({ transaction_date: "yesterday" }).date).toBeNull();
    expect(validateUpiReceiptOcrRaw({ transaction_time: "25:00" }).time).toBeNull();
    expect(validateUpiReceiptOcrRaw({ confidence: "high" }).confidence).toBe(0);
  });

  it("moves a VPA returned as the merchant into upiId", () => {
    const result = validateUpiReceiptOcrRaw({ merchant_name: "swiggy@ybl" });
    expect(result.merchantName).toBeNull();
    expect(result.upiId).toBe("swiggy@ybl");
  });

  it("knows an empty result", () => {
    expect(isEmptyOcrResult(validateUpiReceiptOcrRaw({}))).toBe(true);
    expect(isEmptyOcrResult(validateUpiReceiptOcrRaw({ amount: 10 }))).toBe(false);
  });
});

describe("ocrResultToImportedTransaction", () => {
  it("produces the text parser's shape with method ocr and warnings", () => {
    const tx = ocrResultToImportedTransaction(validateUpiReceiptOcrRaw({ amount: 450, transaction_status: "pending" }), "screenshot.png");
    expect(tx.method).toBe("ocr");
    expect(tx.amount).toBe(450);
    expect(tx.amountCandidates).toEqual([450]);
    expect(tx.sourceText).toBe("screenshot.png");
    expect(tx.warnings).toEqual(["no_merchant", "no_reference", "no_date", "unknown_direction", "pending_transaction", "low_confidence"]);
  });

  it("does not flag low confidence when the model is sure", () => {
    const tx = ocrResultToImportedTransaction(validateUpiReceiptOcrRaw({ amount: 450, confidence: 0.9 }), "x");
    expect(tx.warnings).not.toContain("low_confidence");
  });
});
