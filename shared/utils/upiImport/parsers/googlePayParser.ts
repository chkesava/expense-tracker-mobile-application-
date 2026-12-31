/**
 * Google Pay (India) share text. Representative formats:
 *
 *   Paid ₹450.00 to Swiggy
 *   UPI transaction ID: 123456789012
 *   Google transaction ID: CICAgKD...
 *   30 Dec 2026, 10:15 am
 *
 *   ₹450 paid to Swiggy on 30 Dec 2026. UPI transaction ID: 123456789012
 *   Payment of ₹450 to Swiggy is successful. UPI transaction ID: ...
 *   You received ₹200 from Ravi Kumar. UPI transaction ID: ...
 *
 * Formats change with app versions: verify against a real share before
 * claiming support (docs/UPI_SHARE_IMPORT.md lists what was tested).
 */

import { cleanCounterpartyName, findSecondaryReferenceId, parseAmountToken } from "../common";
import type { AdapterFields, UpiReceiptAdapter } from "../types";

const AMOUNT = String.raw`(?:₹|Rs\.?|INR)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)`;

const PAID_TO = new RegExp(String.raw`\b(?:paid|sent)\s+${AMOUNT}\s+to\s+(.+?)(?:\s+on\s+|\s*[.\n]|$)`, "i");
const AMOUNT_PAID_TO = new RegExp(String.raw`${AMOUNT}\s+(?:paid|sent)\s+to\s+(.+?)(?:\s+on\s+|\s*[.\n]|$)`, "i");
const PAYMENT_OF_TO = new RegExp(String.raw`\bpayment\s+of\s+${AMOUNT}\s+to\s+(.+?)\s+(?:is|was|has)\b`, "i");
const RECEIVED_FROM = new RegExp(String.raw`\b(?:received|got)\s+${AMOUNT}\s+from\s+(.+?)(?:\s+on\s+|\s*[.\n]|$)`, "i");
const AMOUNT_RECEIVED_FROM = new RegExp(String.raw`${AMOUNT}\s+received\s+from\s+(.+?)(?:\s+on\s+|\s*[.\n]|$)`, "i");

export const googlePayParser: UpiReceiptAdapter = {
  app: "google_pay",

  detect(text) {
    return /\b(?:google\s*pay|g\s*pay|gpay)\b|gpay\.app\.goo\.gl|pay\.google\.com|google\s+transaction\s+id/i.test(text);
  },

  parse(text) {
    const fields: AdapterFields = {};

    const expense = text.match(PAID_TO) ?? text.match(AMOUNT_PAID_TO) ?? text.match(PAYMENT_OF_TO);
    const income = text.match(RECEIVED_FROM) ?? text.match(AMOUNT_RECEIVED_FROM);
    const hit = expense ?? income;
    if (hit) {
      const amount = parseAmountToken(hit[1]);
      if (amount !== null) fields.amount = amount;
      const name = cleanCounterpartyName(hit[2]);
      if (name) fields.merchantName = name;
      fields.direction = expense ? "expense" : "income";
    }

    const upiTxn = text.match(/\bUPI\s+transaction\s+id\s*[:#-]?\s*([A-Z0-9]{10,35})\b/i);
    if (upiTxn) fields.referenceId = upiTxn[1].toUpperCase();

    const google = findSecondaryReferenceId(text, fields.referenceId ?? null);
    if (google) fields.secondaryReferenceId = google;

    return fields;
  },
};
