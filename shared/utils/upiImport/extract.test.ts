import { describe, expect, it } from "vitest";

import { canSaveImportedTransaction, extractUpiTransaction, looksLikeUpiReceipt } from "./extract";

/**
 * Representative share texts. They follow the formats the apps have used
 * publicly; docs/UPI_SHARE_IMPORT.md records which were verified on a
 * device, so a format change shows up here first.
 */
const GOOGLE_PAY_PAID = `Paid ₹450.00 to Swiggy
UPI transaction ID: 234567890123
Google transaction ID: CICAgKDhx9n0TQ
30 Dec 2026, 10:15 am
https://gpay.app.goo.gl/abc123`;

const GOOGLE_PAY_ONE_LINE = "₹1,250 paid to Reliance Fresh on 29 Dec 2026. UPI transaction ID: 345678901234. Google Pay";

const GOOGLE_PAY_RECEIVED = `You received ₹2,000 from Ravi Kumar
UPI transaction ID: 456789012345
Google transaction ID: CICAgKDhx9n0TR
30 Dec 2026, 6:45 pm`;

const PHONEPE_PAID = `Paid to
Zomato
₹320
Paid successfully
30 Dec 2026, 08:12 PM
Transaction ID
T2612302012123456789012
UTR: 636012345678
Paid by
HDFC Bank ****1234
Powered by PhonePe`;

const PAYTM_PAID = `Paid Successfully
₹899
To: Apollo Pharmacy
UPI Ref No: 636098765432
Order ID: 20261230111213141
30 Dec 2026, 09:05 AM
From: ICICI Bank - 5678
Paytm`;

const BHIM_PAID = `BHIM UPI
Transaction Successful
Amount: ₹150.00
To: Uber India (uber@icici)
From: Ravi Kumar (ravi.k@upi)
UPI Ref No: 636011122233
Date: 30-12-2026 07:30:45
Remarks: Airport cab`;

const FAILED = `Payment failed
₹450 to Swiggy could not be completed
UPI transaction ID: 234567890999
30 Dec 2026, 10:20 am
Google Pay`;

const PENDING = `Payment of ₹5,000 to Ramesh Traders is pending
UPI transaction ID: 234567891000
30 Dec 2026`;

const MULTI_AMOUNT = `Paid ₹450 to Swiggy
You saved ₹60 with coupon
Cashback ₹15 credited to your wallet
Available balance ₹8,200
UPI transaction ID: 234567890124
30 Dec 2026`;

describe("extractUpiTransaction", () => {
  it("Scenario 1: Google Pay paid text", () => {
    const tx = extractUpiTransaction(GOOGLE_PAY_PAID);
    expect(tx).toMatchObject({
      amount: 450,
      direction: "expense",
      merchantName: "Swiggy",
      referenceId: "234567890123",
      secondaryReferenceId: "CICAgKDhx9n0TQ",
      date: "2026-12-30",
      time: "10:15",
      paymentApp: "google_pay",
      status: "success",
      method: "text",
    });
    expect(tx.warnings).toEqual([]);
    expect(tx.confidence).toBeGreaterThanOrEqual(0.9);
    expect(canSaveImportedTransaction(tx)).toBe(true);
  });

  it("Scenario 1b: Google Pay one-line text with Indian commas", () => {
    const tx = extractUpiTransaction(GOOGLE_PAY_ONE_LINE);
    expect(tx).toMatchObject({ amount: 1250, merchantName: "Reliance Fresh", referenceId: "345678901234", date: "2026-12-29", direction: "expense", paymentApp: "google_pay" });
  });

  it("Scenario 12: an incoming payment becomes an income, not an expense", () => {
    const tx = extractUpiTransaction(GOOGLE_PAY_RECEIVED);
    expect(tx).toMatchObject({ amount: 2000, direction: "income", merchantName: "Ravi Kumar", referenceId: "456789012345", time: "18:45", status: "success" });
    expect(canSaveImportedTransaction(tx)).toBe(true);
  });

  it("Scenario 2: PhonePe detail layout", () => {
    const tx = extractUpiTransaction(PHONEPE_PAID);
    expect(tx).toMatchObject({
      amount: 320,
      direction: "expense",
      merchantName: "Zomato",
      referenceId: "636012345678",
      secondaryReferenceId: "T2612302012123456789012",
      date: "2026-12-30",
      time: "20:12",
      paymentApp: "phonepe",
      status: "success",
      accountHint: "HDFC Bank ****1234",
    });
    expect(tx.warnings).toEqual([]);
  });

  it("Scenario 3: Paytm detail layout", () => {
    const tx = extractUpiTransaction(PAYTM_PAID);
    expect(tx).toMatchObject({
      amount: 899,
      direction: "expense",
      merchantName: "Apollo Pharmacy",
      referenceId: "636098765432",
      secondaryReferenceId: "20261230111213141",
      date: "2026-12-30",
      time: "09:05",
      paymentApp: "paytm",
      status: "success",
      accountHint: "ICICI Bank - 5678",
    });
  });

  it("BHIM layout keeps the payee, not the payer, and the remark", () => {
    const tx = extractUpiTransaction(BHIM_PAID);
    expect(tx).toMatchObject({
      amount: 150,
      direction: "expense",
      merchantName: "Uber India",
      upiId: "uber@icici",
      referenceId: "636011122233",
      date: "2026-12-30",
      time: "07:30",
      paymentApp: "bhim",
      status: "success",
      note: "Airport cab",
    });
  });

  it("Scenario 6: a failed receipt is never saveable", () => {
    const tx = extractUpiTransaction(FAILED);
    expect(tx.status).toBe("failed");
    expect(tx.warnings).toContain("failed_transaction");
    expect(tx.amount).toBe(450);
    expect(canSaveImportedTransaction(tx)).toBe(false);
  });

  it("a pending receipt is flagged for review", () => {
    const tx = extractUpiTransaction(PENDING);
    expect(tx.status).toBe("pending");
    expect(tx.warnings).toContain("pending_transaction");
    expect(tx.amount).toBe(5000);
    expect(tx.merchantName).toBe("Ramesh Traders");
  });

  it("Scenario 5: several amounts, the payment wins and the others stay selectable", () => {
    const tx = extractUpiTransaction(MULTI_AMOUNT);
    expect(tx.amount).toBe(450);
    expect(tx.warnings).not.toContain("ambiguous_amount");
    expect(tx.amountCandidates).toEqual([450]);
  });

  it("flags truly ambiguous amounts instead of choosing silently", () => {
    const tx = extractUpiTransaction("₹450\n₹120\nUPI Ref No: 636000000001");
    expect(tx.amount).toBe(450);
    expect(tx.warnings).toContain("ambiguous_amount");
    expect(tx.amountCandidates).toEqual([450, 120]);
    expect(tx.confidence).toBeLessThan(0.7);
  });

  it("Scenario 11: unsupported or empty text yields nothing, with no invented fields", () => {
    for (const text of ["", "   ", "Hello", "Meeting at 5", "Here is the document you asked for"]) {
      const tx = extractUpiTransaction(text);
      expect(tx.amount).toBeNull();
      expect(tx.merchantName).toBeNull();
      expect(tx.referenceId).toBeNull();
      expect(tx.warnings).toEqual(["unsupported_text"]);
      expect(canSaveImportedTransaction(tx)).toBe(false);
    }
    expect(looksLikeUpiReceipt("Paid ₹10 to tea stall")).toBe(true);
    expect(looksLikeUpiReceipt("ravi@okaxis")).toBe(true);
  });

  it("an unknown app still parses through the generic patterns", () => {
    const tx = extractUpiTransaction("Paid ₹99 to Chai Point (chaipoint@okhdfcbank) via Amazon Pay UPI. UPI Ref 636055566677. 30/12/2026 4:10 pm");
    expect(tx).toMatchObject({ amount: 99, merchantName: "Chai Point", upiId: "chaipoint@okhdfcbank", referenceId: "636055566677", date: "2026-12-30", time: "16:10", paymentApp: "amazon_pay", direction: "expense" });
  });

  it("an amount without a direction asks the user instead of assuming an expense", () => {
    const tx = extractUpiTransaction("₹450\nUPI Ref No: 636000000002\n30 Dec 2026");
    expect(tx.direction).toBe("unknown");
    expect(tx.warnings).toContain("unknown_direction");
    expect(canSaveImportedTransaction(tx)).toBe(false);
  });

  it("missing fields stay null and are listed as warnings", () => {
    const tx = extractUpiTransaction("Paid ₹75 to Tea Stall");
    expect(tx).toMatchObject({ amount: 75, merchantName: "Tea Stall", referenceId: null, date: null, time: null, upiId: null });
    expect(tx.warnings).toEqual(["no_reference", "no_date"]);
  });

  it("keeps the original text for the review screen", () => {
    expect(extractUpiTransaction(GOOGLE_PAY_PAID).sourceText).toBe(GOOGLE_PAY_PAID);
  });
});
