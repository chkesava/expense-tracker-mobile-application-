/**
 * PhonePe share text. Representative detail layout (one field per line):
 *
 *   Paid to
 *   Swiggy
 *   ₹450
 *   Paid successfully
 *   30 Dec 2026, 10:15 AM
 *   Transaction ID
 *   T2612301015123456789012
 *   UTR: 636012345678
 *   Paid by
 *   HDFC Bank ****1234
 *
 * and the one-line form "Paid ₹450 to Swiggy on PhonePe. Transaction ID: T…".
 * PhonePe's own id starts with "T" + 19-22 digits; the UTR is the UPI-level
 * reference that other apps also show, so it is the stronger duplicate key.
 */

import { cleanCounterpartyName } from "../common";
import type { AdapterFields, UpiReceiptAdapter } from "../types";

export const phonePeParser: UpiReceiptAdapter = {
  app: "phonepe",

  detect(text) {
    return /\bphone\s*pe\b|phonepe|phon\.pe|\bT\d{19,22}\b/i.test(text);
  },

  parse(text, lines) {
    const fields: AdapterFields = {};

    // Label-on-one-line layouts.
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const next = lines[i + 1] ?? "";
      if (/^paid to$/i.test(line) && next) {
        const name = cleanCounterpartyName(next);
        if (name) {
          fields.merchantName = name;
          fields.direction = "expense";
        }
      } else if (/^received from$/i.test(line) && next) {
        const name = cleanCounterpartyName(next);
        if (name) {
          fields.merchantName = name;
          fields.direction = "income";
        }
      } else if (/^transaction id$/i.test(line) && /^[A-Z0-9]{10,35}$/i.test(next)) {
        fields.secondaryReferenceId = next.toUpperCase();
      } else if (/^(?:paid by|debited from)$/i.test(line) && next) {
        fields.accountHint = next;
      }
    }

    const utr = text.match(/\bUTR\s*(?:no\.?|number)?\s*[:#-]?\s*([0-9]{10,22})\b/i);
    if (utr) {
      fields.referenceId = utr[1];
    } else {
      const txn = text.match(/\bTransaction\s+id\s*[:#-]?\s*(T\d{19,22}|[A-Z0-9]{10,35})\b/i);
      if (txn) fields.referenceId = txn[1].toUpperCase();
    }
    if (fields.secondaryReferenceId && fields.secondaryReferenceId === fields.referenceId) {
      delete fields.secondaryReferenceId;
    }

    return fields;
  },
};
