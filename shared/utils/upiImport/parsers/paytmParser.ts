/**
 * Paytm share text. Representative formats:
 *
 *   Paid Successfully
 *   ₹450
 *   To: Swiggy
 *   UPI Ref No: 636012345678
 *   Order ID: 12345678901234
 *   30 Dec 2026, 10:15 AM
 *   From: HDFC Bank - 1234
 *
 *   Money Sent Successfully! ₹450 sent to Swiggy (swiggy@paytm). UPI Ref No: …
 *   Money Received ₹200 from Ravi Kumar. UPI Ref No: …
 */

import { cleanCounterpartyName } from "../common";
import type { AdapterFields, UpiReceiptAdapter } from "../types";

export const paytmParser: UpiReceiptAdapter = {
  app: "paytm",

  detect(text) {
    return /\bpaytm\b/i.test(text);
  },

  parse(text, lines) {
    const fields: AdapterFields = {};

    for (const line of lines) {
      const to = line.match(/^(?:to|paid to|sent to)\s*[:\-]\s*(.+)/i);
      if (to) {
        const name = cleanCounterpartyName(to[1]);
        if (name) {
          fields.merchantName = name;
          fields.direction = "expense";
        }
        continue;
      }
      const from = line.match(/^(?:received from)\s*[:\-]\s*(.+)/i);
      if (from) {
        const name = cleanCounterpartyName(from[1]);
        if (name) {
          fields.merchantName = name;
          fields.direction = "income";
        }
        continue;
      }
      // "From: HDFC Bank - 1234" is the payer account on an outgoing receipt.
      const payer = line.match(/^from\s*[:\-]\s*(.+)/i);
      if (payer && /\d{4}\b/.test(payer[1])) {
        fields.accountHint = payer[1].trim();
      }
    }

    if (/\bmoney\s+received\b/i.test(text)) fields.direction = "income";
    if (/\bmoney\s+sent\b/i.test(text)) fields.direction = "expense";

    const ref = text.match(/\bUPI\s+ref(?:erence)?\.?\s*(?:no\.?|number|id)?\s*[:#-]?\s*([A-Z0-9]{10,35})\b/i);
    if (ref) fields.referenceId = ref[1].toUpperCase();

    const order = text.match(/\bOrder\s*(?:id|no\.?)\s*[:#-]?\s*([A-Z0-9]{8,40})\b/i);
    if (order && order[1].toUpperCase() !== fields.referenceId) fields.secondaryReferenceId = order[1];

    return fields;
  },
};
