import { describe, expect, it } from "vitest";

import { extractUpiTransaction, looksLikeUpiReceipt } from "./extract";
import { suggestForImport } from "./suggest";
import { buildImportExpenseInput, buildImportIncomeInput, importNote, matchAccountFromHint, pickImportSource } from "./review";

const accounts = [
  { id: "a1", name: "HDFC Savings", last4: "1234", institutionName: "HDFC Bank" },
  { id: "a2", name: "ICICI Salary", last4: "5678" },
  { id: "a3", name: "SBI 1234", institutionName: "State Bank of India" },
];

describe("pickImportSource", () => {
  it("prefers receipt-like text, then an image, then a PDF", () => {
    expect(pickImportSource({ text: "Paid ₹450 to Swiggy", files: [{ mimeType: "image/png" }] }, looksLikeUpiReceipt)).toBe("text");
    expect(pickImportSource({ text: "Check this out", files: [{ mimeType: "image/png" }] }, looksLikeUpiReceipt)).toBe("image");
    expect(pickImportSource({ text: null, files: [{ mimeType: "application/pdf" }] }, looksLikeUpiReceipt)).toBe("pdf");
    expect(pickImportSource({ text: "Hello", files: [] }, looksLikeUpiReceipt)).toBe("text");
    expect(pickImportSource({ text: null, files: [] }, looksLikeUpiReceipt)).toBe("none");
  });

  it("PhonePe: an image with a caption that has no amount reads the image, a real receipt text still wins", () => {
    const hasAmount = (t: string) => extractUpiTransaction(t).amount !== null;
    const caption = ["Paid using PhonePe UPI.", "Explore the app now:", "https://phon.pe/download"].join("\n");
    expect(pickImportSource({ text: caption, files: [{ mimeType: "image/jpeg" }] }, looksLikeUpiReceipt, hasAmount)).toBe("image");
    expect(pickImportSource({ text: caption, files: [] }, looksLikeUpiReceipt, hasAmount)).toBe("text");
    expect(pickImportSource({ text: "Paid ₹450 to Swiggy", files: [{ mimeType: "image/jpeg" }] }, looksLikeUpiReceipt, hasAmount)).toBe("text");
  });
});

describe("matchAccountFromHint", () => {
  it("matches the masked last four digits, using the bank name to break ties", () => {
    expect(matchAccountFromHint("HDFC Bank ****1234", accounts)).toBe("a1");
    expect(matchAccountFromHint("State Bank of India XXXX1234", accounts)).toBe("a3");
    expect(matchAccountFromHint("ICICI Bank - 5678", accounts)).toBe("a2");
  });

  it("falls back to the default account when nothing matches or there is no hint", () => {
    expect(matchAccountFromHint(null, accounts)).toBe("a1");
    expect(matchAccountFromHint("Axis Bank ****9999", accounts)).toBe("a1");
    expect(matchAccountFromHint("HDFC Bank", accounts)).toBe("a1");
    expect(matchAccountFromHint("HDFC Bank ****1234", [])).toBe("");
  });
});

describe("importNote", () => {
  it("names the merchant, adds the remark, falls back to the VPA", () => {
    expect(importNote({ merchantName: "Swiggy", note: null, upiId: "swiggy@upi" })).toBe("Swiggy");
    expect(importNote({ merchantName: "Uber India", note: "Airport cab", upiId: null })).toBe("Uber India · Airport cab");
    expect(importNote({ merchantName: null, note: null, upiId: "ravi@ybl" })).toBe("ravi@ybl");
    expect(importNote({ merchantName: "Ravi", note: null, upiId: null }, "Ravi Kumar")).toBe("Ravi Kumar");
  });
});

describe("buildImport*Input", () => {
  const tx = extractUpiTransaction("Paid ₹450.00 to Swiggy\nUPI transaction ID: 234567890123\n30 Dec 2026, 10:15 am\nGoogle Pay");
  const suggestion = suggestForImport(tx);

  it("writes the exact createExpense payload with provenance and the merchant category", () => {
    const input = buildImportExpenseInput({ tx, suggestion, amount: 450, direction: "expense", date: "2026-12-30", accountId: "a1" });
    expect(input).toMatchObject({
      amount: 450,
      category: suggestion.category,
      subcategory: suggestion.subcategory,
      date: "2026-12-30",
      month: "2026-12",
      accountId: "a1",
      note: "Swiggy",
      tags: [],
      time: "10:15",
      provenance: { importSource: "upi_share", importSourceApp: "google_pay", importMethod: "text", upiReferenceId: "234567890123" },
    });
    expect("upiId" in input.provenance).toBe(false);
  });

  it("uses the user's default category when there is no suggestion", () => {
    const unknown = extractUpiTransaction("Paid ₹75 to Ramesh Kumar\nUPI Ref No: 636000000009");
    const input = buildImportExpenseInput({ tx: unknown, suggestion: suggestForImport(unknown), amount: 75, direction: "expense", date: "2026-12-30", accountId: "", defaultCategory: "Miscellaneous" });
    expect(input.category).toBe("Miscellaneous");
    expect(input.accountId).toBeNull();
  });

  it("writes the createIncome payload for money received", () => {
    const received = extractUpiTransaction("You received ₹2,000 from Ravi Kumar\nUPI transaction ID: 456789012345\n30 Dec 2026, 6:45 pm");
    const input = buildImportIncomeInput({ tx: received, suggestion: suggestForImport(received), amount: 2000, direction: "income", date: "2026-12-30", accountId: "a2" });
    expect(input).toMatchObject({ amount: 2000, source: "Other Income", date: "2026-12-30", month: "2026-12", accountId: "a2", note: "Ravi Kumar", time: "18:45" });
    expect(input.provenance.upiReferenceId).toBe("456789012345");
  });
});
