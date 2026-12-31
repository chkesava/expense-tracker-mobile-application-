/**
 * BHIM share text. Representative format:
 *
 *   Transaction Successful
 *   Amount: ₹450.00
 *   To: Swiggy (swiggy@upi)
 *   From: Ravi Kumar (ravi@upi)
 *   UPI Ref No: 636012345678
 *   Date: 30-12-2026 10:15:15
 *   Remarks: Food
 *
 * BHIM prints both parties; direction comes from the status line and the
 * payer VPA (the user's own) is not the counterparty.
 */

import { cleanCounterpartyName, findUpiId, parseAmountToken } from "../common";
import type { AdapterFields, UpiReceiptAdapter } from "../types";

export const bhimParser: UpiReceiptAdapter = {
  app: "bhim",

  detect(text) {
    return /\bbhim\b/i.test(text);
  },

  parse(text, lines) {
    const fields: AdapterFields = {};
    const incoming = /\b(?:money\s+received|received\s+from|credited)\b/i.test(text) && !/\b(?:paid to|sent to|debited)\b/i.test(text);
    fields.direction = incoming ? "income" : "expense";

    for (const line of lines) {
      const amount = line.match(/^amount\s*[:\-]\s*(?:₹|Rs\.?|INR)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
      if (amount) {
        const value = parseAmountToken(amount[1]);
        if (value !== null) fields.amount = value;
        continue;
      }
      const to = line.match(/^(?:to|payee)\s*[:\-]\s*(.+)/i);
      if (to && !incoming) {
        const name = cleanCounterpartyName(to[1]);
        if (name) fields.merchantName = name;
        const vpa = findUpiId(to[1]);
        if (vpa) fields.upiId = vpa;
        continue;
      }
      const from = line.match(/^(?:from|payer)\s*[:\-]\s*(.+)/i);
      if (from && incoming) {
        const name = cleanCounterpartyName(from[1]);
        if (name) fields.merchantName = name;
        const vpa = findUpiId(from[1]);
        if (vpa) fields.upiId = vpa;
      }
    }

    const ref = text.match(/\bUPI\s+ref(?:erence)?\.?\s*(?:no\.?|number|id)?\s*[:#-]?\s*([A-Z0-9]{10,35})\b/i);
    if (ref) fields.referenceId = ref[1].toUpperCase();

    return fields;
  },
};
