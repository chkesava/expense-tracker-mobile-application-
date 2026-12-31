import { describe, expect, it } from "vitest";

import {
  chooseAmount,
  cleanCounterpartyName,
  detectDirection,
  detectPaymentApp,
  detectStatus,
  findAccountHint,
  findAmountCandidates,
  findCounterparty,
  findDate,
  findReferenceId,
  findSecondaryReferenceId,
  findTime,
  findUpiId,
  toLines,
} from "./common";

describe("amounts", () => {
  it("reads ₹, Rs, Rs., INR, Indian commas and decimals", () => {
    const lines = toLines("Paid ₹1,23,456.50\nRs 450\nRs. 20.5\nINR 99\n300 Rs");
    expect(findAmountCandidates(lines).map((c) => c.amount)).toEqual([123456.5, 450, 20.5, 99, 300]);
  });

  it("ignores balances, cashback and rewards when picking the amount", () => {
    const lines = toLines("Paid ₹450 to Swiggy\nAvailable balance: ₹12,000\nYou won ₹15 cashback");
    const candidates = findAmountCandidates(lines);
    expect(chooseAmount(candidates)).toEqual({ amount: 450, ambiguous: false });
  });

  it("flags several equally plausible amounts instead of guessing silently", () => {
    const lines = toLines("₹450\n₹120\nSwiggy order");
    expect(chooseAmount(findAmountCandidates(lines))).toEqual({ amount: 450, ambiguous: true });
  });

  it("returns no amount for text without one", () => {
    expect(chooseAmount(findAmountCandidates(toLines("Thanks for your order")))).toEqual({ amount: null, ambiguous: false });
  });

  it("rejects zero and absurd values", () => {
    expect(findAmountCandidates(toLines("₹0.00 paid\n₹99999999999 paid"))).toEqual([]);
  });
});

describe("direction and status", () => {
  it("detects money out and money in", () => {
    expect(detectDirection("Paid ₹450 to Swiggy")).toBe("expense");
    expect(detectDirection("You received ₹200 from Ravi")).toBe("income");
    expect(detectDirection("₹200 credited to your account")).toBe("income");
    expect(detectDirection("Order confirmed")).toBe("unknown");
  });

  it("never treats a failed or pending receipt as success", () => {
    expect(detectStatus("Payment of ₹450 to Swiggy failed")).toBe("failed");
    expect(detectStatus("Transaction declined by bank")).toBe("failed");
    expect(detectStatus("Payment pending. We will update you")).toBe("pending");
    expect(detectStatus("Paid successfully")).toBe("success");
    expect(detectStatus("Paid ₹450 to Swiggy")).toBe("success");
    expect(detectStatus("Swiggy")).toBe("unknown");
  });

  it("failed wins over a success word in the same text", () => {
    expect(detectStatus("Transaction failed. Paid to Swiggy")).toBe("failed");
  });
});

describe("identifiers", () => {
  it("finds a VPA but not an email", () => {
    expect(findUpiId("To swiggy@ybl thanks")).toBe("swiggy@ybl");
    expect(findUpiId("Mail me at ravi.kumar@gmail.com")).toBeNull();
    expect(findUpiId("Swiggy (Swiggy.Order@axisbank)")).toBe("swiggy.order@axisbank");
  });

  it("prefers UPI-level references over app ids", () => {
    expect(findReferenceId("UPI transaction ID: 123456789012")).toBe("123456789012");
    expect(findReferenceId("UPI Ref No: 636012345678")).toBe("636012345678");
    expect(findReferenceId("UTR 636012345678")).toBe("636012345678");
    expect(findReferenceId("Transaction ID: T2612301015123456789012")).toBe("T2612301015123456789012");
    expect(findReferenceId("Order ID: 1234567890")).toBeNull();
  });

  it("keeps the app id separately and never duplicates the UPI reference", () => {
    const text = "UPI transaction ID: 123456789012\nGoogle transaction ID: CICAgKDhx9n0TQ";
    expect(findSecondaryReferenceId(text, "123456789012")).toBe("CICAgKDhx9n0TQ");
    expect(findSecondaryReferenceId("Order ID: 123456789012", "123456789012")).toBeNull();
  });
});

describe("dates and times", () => {
  it("reads the formats Indian apps print", () => {
    expect(findDate("30 Dec 2026, 10:15 am")).toBe("2026-12-30");
    expect(findDate("30-Dec-2026")).toBe("2026-12-30");
    expect(findDate("Dec 30, 2026")).toBe("2026-12-30");
    expect(findDate("2026-12-30")).toBe("2026-12-30");
    expect(findDate("Date: 30-12-2026 10:15:15")).toBe("2026-12-30");
    expect(findDate("30/12/26")).toBe("2026-12-30");
    expect(findDate("5th Jan 2027")).toBe("2027-01-05");
  });

  it("rejects impossible calendar dates and years out of range", () => {
    expect(findDate("31/02/2026")).toBeNull();
    expect(findDate("30 Dec 1926")).toBeNull();
    expect(findDate("no date here")).toBeNull();
  });

  it("reads 12h and 24h clocks and does not mistake a date for a time", () => {
    expect(findTime("30 Dec 2026, 10:15 am")).toBe("10:15");
    expect(findTime("30 Dec 2026, 10:15 PM")).toBe("22:15");
    expect(findTime("12:05 am")).toBe("00:05");
    expect(findTime("Date: 30.12.2026 18:40:03")).toBe("18:40");
    expect(findTime("30.12.2026")).toBeNull();
  });
});

describe("counterparty", () => {
  it("strips VPAs, amounts, dates and status words from the name", () => {
    expect(cleanCounterpartyName("Swiggy (swiggy@upi)")).toBe("Swiggy");
    expect(cleanCounterpartyName("Swiggy on 30 Dec 2026, 10:15 am")).toBe("Swiggy");
    expect(cleanCounterpartyName("Ravi Kumar is successful.")).toBe("Ravi Kumar");
    expect(cleanCounterpartyName("swiggy@upi")).toBeNull();
    expect(cleanCounterpartyName("₹450")).toBeNull();
  });

  it("reads 'to' and 'from' lines, including label-then-value layouts", () => {
    expect(findCounterparty(toLines("Paid ₹450 to Swiggy on 30 Dec"))).toEqual({ name: "Swiggy", direction: "expense" });
    expect(findCounterparty(toLines("Received ₹200 from Ravi Kumar"))).toEqual({ name: "Ravi Kumar", direction: "income" });
    expect(findCounterparty(toLines("To: Apollo Pharmacy"))).toEqual({ name: "Apollo Pharmacy", direction: "expense" });
    expect(findCounterparty(toLines("Paid to\nZomato\n₹320"))).toEqual({ name: "Zomato", direction: "expense" });
    expect(findCounterparty(toLines("₹320"))).toEqual({ name: null, direction: "unknown" });
  });
});

describe("payer account hint and app", () => {
  it("captures the masked payer account", () => {
    expect(findAccountHint(toLines("Paid by\nHDFC Bank ****1234"))).toBe("HDFC Bank ****1234");
    expect(findAccountHint(toLines("From: HDFC Bank - 1234"))).toBe("HDFC Bank - 1234");
    expect(findAccountHint(toLines("Paid to Swiggy"))).toBeNull();
  });

  it("names the app from its signature", () => {
    expect(detectPaymentApp("Google transaction ID: abc")).toBe("google_pay");
    expect(detectPaymentApp("Transaction ID T2612301015123456789012")).toBe("phonepe");
    expect(detectPaymentApp("Paid via Paytm")).toBe("paytm");
    expect(detectPaymentApp("BHIM UPI")).toBe("bhim");
    expect(detectPaymentApp("Amazon Pay UPI")).toBe("amazon_pay");
    expect(detectPaymentApp("Paid via CRED UPI")).toBe("cred");
    expect(detectPaymentApp("super.money receipt")).toBe("super_money");
    expect(detectPaymentApp("Paid with Navi UPI")).toBe("navi");
    expect(detectPaymentApp("POP UPI · earn POPcoins")).toBe("pop");
    expect(detectPaymentApp("slice UPI payment")).toBe("slice");
    // A PhonePe receipt paid from a slice account is still PhonePe.
    expect(detectPaymentApp(["Powered by PhonePe", "Debited from slice XXXX5365"].join(" "))).toBe("phonepe");
    expect(detectPaymentApp("Paid ₹10")).toBe("unknown");
  });
});
