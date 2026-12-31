/**
 * The fallback for any UPI app (Amazon Pay, WhatsApp Pay, CRED, bank apps)
 * and for the fields a provider adapter left empty. It relies only on the
 * patterns every UPI receipt shares: a rupee amount, "paid to" / "received
 * from", a VPA, a UPI reference and a date.
 */

import {
  chooseAmount,
  detectDirection,
  detectStatus,
  findAccountHint,
  findAmountCandidates,
  findCounterparty,
  findDate,
  findNote,
  findReferenceId,
  findSecondaryReferenceId,
  findTime,
  findUpiId,
} from "../common";
import type { AdapterFields, UpiReceiptAdapter } from "../types";

export interface GenericParse extends AdapterFields {
  amountCandidates: number[];
  ambiguousAmount: boolean;
}

export function parseGeneric(text: string, lines: string[]): GenericParse {
  const candidates = findAmountCandidates(lines);
  const { amount, ambiguous } = chooseAmount(candidates);
  const counterparty = findCounterparty(lines);
  const direction = counterparty.direction !== "unknown" ? counterparty.direction : detectDirection(text);
  const referenceId = findReferenceId(text);

  const fields: GenericParse = {
    amountCandidates: [...new Set(candidates.filter((c) => !c.excluded).map((c) => c.amount))],
    ambiguousAmount: ambiguous,
    direction,
    status: detectStatus(text),
  };
  if (amount !== null) fields.amount = amount;
  if (counterparty.name) fields.merchantName = counterparty.name;
  const upiId = findUpiId(text);
  if (upiId) fields.upiId = upiId;
  if (referenceId) fields.referenceId = referenceId;
  const secondary = findSecondaryReferenceId(text, referenceId);
  if (secondary) fields.secondaryReferenceId = secondary;
  const date = findDate(text);
  if (date) fields.date = date;
  const time = findTime(text);
  if (time) fields.time = time;
  const accountHint = findAccountHint(lines);
  if (accountHint) fields.accountHint = accountHint;
  const note = findNote(lines);
  if (note) fields.note = note;
  return fields;
}

export const genericUpiParser: UpiReceiptAdapter = {
  app: "unknown",
  detect: () => true,
  parse: (text, lines) => {
    const { amountCandidates: _candidates, ambiguousAmount: _ambiguous, ...fields } = parseGeneric(text, lines);
    return fields;
  },
};
