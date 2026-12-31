/**
 * SPENDLY-806: provider-independent patterns for UPI receipt text. The
 * adapters use these for their anchors, and the extractor runs them as the
 * fallback when an adapter stays silent on a field.
 */

import { isValidDateKey } from "../dates";
import { roundMoney } from "../money";
import type { ImportDirection, ImportStatus, UpiPaymentApp } from "./types";

export const MAX_IMPORT_AMOUNT = 10_000_000;

/** Lines, trimmed, blanks dropped, Windows and Unicode separators normalised. */
export function toLines(text: string): string[] {
  return text
    .replace(/\u00a0/g, " ")
    .split(/\r?\n|\u2028|\u2029/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

// ── Amounts ─────────────────────────────────────────────────────────────────

const AMOUNT_TOKEN = String.raw`(?:₹|Rs\.?|INR|Rupees?)\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)(?![0-9,])`;
const AMOUNT_RE = new RegExp(AMOUNT_TOKEN, "gi");
/** "450.00 INR", "450 Rs" */
const TRAILING_AMOUNT_RE = /\b([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*(?:₹|Rs\.?|INR)\b/gi;

/** Amounts that are never the transaction: balances, offers, rewards. */
const EXCLUDED_AMOUNT_CONTEXT = /\b(balance|cashback|reward|offer|save|saved|discount|coupon|scratch|bonus|limit|available|outstanding)\b/i;
/** Amounts that are the transaction. */
const TRANSACTION_AMOUNT_CONTEXT = /\b(paid|pay|payment|sent|received|credited|debited|amount|transferred|transfer|total)\b/i;

export function parseAmountToken(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "");
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0 || value > MAX_IMPORT_AMOUNT) return null;
  return roundMoney(value);
}

export interface AmountCandidate {
  amount: number;
  line: string;
  lineIndex: number;
  /** Prefer these when more than one amount is on the receipt. */
  transactional: boolean;
  excluded: boolean;
}

export function findAmountCandidates(lines: string[]): AmountCandidate[] {
  const out: AmountCandidate[] = [];
  lines.forEach((line, lineIndex) => {
    const seen = new Set<number>();
    for (const re of [AMOUNT_RE, TRAILING_AMOUNT_RE]) {
      re.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = re.exec(line)) !== null) {
        const amount = parseAmountToken(match[1]);
        if (amount === null || seen.has(amount)) continue;
        seen.add(amount);
        out.push({
          amount,
          line,
          lineIndex,
          transactional: TRANSACTION_AMOUNT_CONTEXT.test(line) || /^(?:₹|Rs\.?|INR)/i.test(line),
          excluded: EXCLUDED_AMOUNT_CONTEXT.test(line),
        });
      }
    }
  });
  return out;
}

/**
 * The transaction amount among the candidates, and whether the choice was
 * ambiguous (several plausible amounts, none clearly the payment).
 */
export function chooseAmount(candidates: AmountCandidate[]): { amount: number | null; ambiguous: boolean } {
  const usable = candidates.filter((c) => !c.excluded);
  if (usable.length === 0) return { amount: null, ambiguous: false };
  const transactional = usable.filter((c) => c.transactional);
  const pool = transactional.length > 0 ? transactional : usable;
  const distinct = [...new Set(pool.map((c) => c.amount))];
  if (distinct.length === 1) return { amount: distinct[0], ambiguous: false };
  // Several different amounts with the same standing: take the first, flag it.
  return { amount: pool[0].amount, ambiguous: true };
}

// ── Direction and status ─────────────────────────────────────────────────────

const INCOME_RE = /\b(received from|money received|received ₹|received rs|you received|has paid you|paid you|sent you|credited to your|credited|payment received|got ₹)\b/i;
const EXPENSE_RE = /\b(paid to|sent to|payment to|you paid|paid ₹|paid rs|money sent|paid successfully|sent successfully|debited|transferred to|payment of)\b/i;

export function detectDirection(text: string): ImportDirection {
  const income = INCOME_RE.test(text);
  const expense = EXPENSE_RE.test(text);
  if (income && !expense) return "income";
  if (expense && !income) return "expense";
  if (income && expense) {
    // Both words appear ("Paid to X" and "Received" in a footer): the first wins.
    const incomeAt = text.search(INCOME_RE);
    const expenseAt = text.search(EXPENSE_RE);
    return incomeAt < expenseAt ? "income" : "expense";
  }
  return "unknown";
}

const FAILED_RE = /\b(failed|failure|declined|unsuccessful|not completed|could not be (?:completed|processed)|reversed|refunded|rejected|cancelled|canceled|expired)\b/i;
const PENDING_RE = /\b(pending|processing|in progress|awaiting|under process|being processed)\b/i;
const SUCCESS_RE = /\b(successful(?:ly)?|success|completed|complete|paid to|paid ₹|paid rs|you paid|you received|received (?:₹|rs\.?|inr)|received from|money sent|money received|transaction done)\b/i;

export function detectStatus(text: string): ImportStatus {
  if (FAILED_RE.test(text)) return "failed";
  if (PENDING_RE.test(text)) return "pending";
  if (SUCCESS_RE.test(text)) return "success";
  return "unknown";
}

// ── Identifiers ──────────────────────────────────────────────────────────────

/** A VPA: local part, "@", a dot-free handle. (Emails have dots after the @.) */
const VPA_RE = /\b([a-z0-9][a-z0-9._-]{1,}@[a-z][a-z0-9]{1,})\b(?!\.[a-z])/i;

export function findUpiId(text: string): string | null {
  const match = text.match(VPA_RE);
  return match ? match[1].toLowerCase() : null;
}

/**
 * UPI-level references, strongest first. A UTR / UPI ref is 12 digits; a UPI
 * transaction id can be 12 digits or an alphanumeric token; PhonePe's
 * "Transaction ID" is T + 19-22 digits.
 */
const REFERENCE_PATTERNS: RegExp[] = [
  /\bUPI\s*(?:transaction|txn)?\s*(?:reference|ref\.?)?\s*(?:id|no\.?|number)?\s*[:#-]?\s*([A-Z0-9]{10,35})\b/i,
  /\bUTR\s*(?:no\.?|number)?\s*[:#-]?\s*([0-9]{10,22})\b/i,
  /\b(?:RRN|Ref(?:erence)?\s*(?:no\.?|number|id))\s*[:#-]?\s*([A-Z0-9]{10,35})\b/i,
  /\b(?:Transaction|Txn)\s*(?:id|no\.?|number)\s*[:#-]?\s*([A-Z0-9]{10,35})\b/i,
];

const SECONDARY_REFERENCE_PATTERNS: RegExp[] = [
  /\bGoogle\s*transaction\s*(?:id|no\.?)\s*[:#-]?\s*([A-Za-z0-9_-]{10,60})\b/i,
  /\bOrder\s*(?:id|no\.?)\s*[:#-]?\s*([A-Z0-9]{8,40})\b/i,
  /\b(?:Merchant\s*)?(?:Txn|Transaction)\s*ref(?:erence)?\s*(?:no\.?|id)?\s*[:#-]?\s*([A-Z0-9]{8,40})\b/i,
];

function firstMatch(text: string, patterns: RegExp[]): string | null {
  for (const re of patterns) {
    const match = text.match(re);
    if (match && match[1]) return match[1];
  }
  return null;
}

export function findReferenceId(text: string): string | null {
  const value = firstMatch(text, REFERENCE_PATTERNS);
  return value ? value.toUpperCase() : null;
}

export function findSecondaryReferenceId(text: string, exclude: string | null): string | null {
  const value = firstMatch(text, SECONDARY_REFERENCE_PATTERNS);
  if (!value) return null;
  if (exclude && value.toUpperCase() === exclude) return null;
  return value;
}

// ── Dates and times ──────────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_NAME = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*`;

const DATE_PATTERNS: Array<{ re: RegExp; build: (m: RegExpMatchArray) => [number, number, number] }> = [
  // 30 Dec 2026 · 30-Dec-2026 · 30 December, 2026
  { re: new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[\s/.,-]*${MONTH_NAME}[\s/.,-]*(\d{4})\b`, "i"), build: (m) => [Number(m[3]), MONTHS[m[2].slice(0, 3).toLowerCase()], Number(m[1])] },
  // Dec 30, 2026 · December 30 2026
  { re: new RegExp(String.raw`\b${MONTH_NAME}\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`, "i"), build: (m) => [Number(m[3]), MONTHS[m[1].slice(0, 3).toLowerCase()], Number(m[2])] },
  // 2026-12-30
  { re: /\b(\d{4})-(\d{2})-(\d{2})\b/, build: (m) => [Number(m[1]), Number(m[2]), Number(m[3])] },
  // 30/12/2026 · 30-12-2026 · 30.12.2026 (day first, as every Indian app prints)
  { re: /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/, build: (m) => [Number(m[3]), Number(m[2]), Number(m[1])] },
  // 30/12/26
  { re: /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})\b(?![:\d])/, build: (m) => [2000 + Number(m[3]), Number(m[2]), Number(m[1])] },
];

function dateKey(year: number, month: number, day: number): string | null {
  if (!month || !day) return null;
  const key = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidDateKey(key) && year >= 2000 && year <= 2100 ? key : null;
}

export function findDate(text: string): string | null {
  for (const { re, build } of DATE_PATTERNS) {
    const match = text.match(re);
    if (!match) continue;
    const [y, m, d] = build(match);
    const key = dateKey(y, m, d);
    if (key) return key;
  }
  return null;
}

const TIME_RE = /\b(\d{1,2})[:.](\d{2})(?::(\d{2}))?\s*(am|pm|AM|PM|a\.m\.|p\.m\.)?\b/;

export function findTime(text: string): string | null {
  // Avoid reading "30.12.2026" as a time: strip date tokens first.
  const withoutDates = text.replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, " ");
  const match = withoutDates.match(TIME_RE);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[4]?.toLowerCase().replace(/\./g, "");
  if (minute > 59) return null;
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

// ── Counterparty ─────────────────────────────────────────────────────────────

const COUNTERPARTY_PATTERNS: Array<{ re: RegExp; direction: ImportDirection }> = [
  { re: /\b(?:paid|sent|payment(?:\s+of\s+(?:₹|Rs\.?|INR)?\s*[0-9.,]+)?|transferred)\s+(?:(?:₹|Rs\.?|INR)\s*[0-9.,]+\s+)?to[:\s]+(.+)/i, direction: "expense" },
  { re: /\b(?:received|credited)\s+(?:(?:₹|Rs\.?|INR)\s*[0-9.,]+\s+)?from[:\s]+(.+)/i, direction: "income" },
  { re: /^(?:to|paid to|payee|recipient|beneficiary)\s*[:\-]\s*(.+)/i, direction: "expense" },
  { re: /^(?:from|received from|payer|sender)\s*[:\-]\s*(.+)/i, direction: "income" },
];

/** Trailing clutter on a "Paid to Swiggy on 30 Dec, 10:15 am" line. */
const NAME_TAIL_RE = /\s+(?:on|at|dated|via|using|is|was|has|for|with)\b.*$/i;

export function cleanCounterpartyName(raw: string): string | null {
  let name = raw.replace(/\u00a0/g, " ").trim();
  // Drop a parenthesised or bare VPA, and anything after a separator.
  name = name.replace(/\(([^)]*@[^)]*)\)/g, " ").replace(VPA_RE, " ");
  name = name.replace(/[|•·]+.*$/, " ");
  name = name.replace(NAME_TAIL_RE, "");
  name = name.replace(new RegExp(AMOUNT_TOKEN, "gi"), " ");
  name = name.replace(/\b(?:successful(?:ly)?|success|completed)\b/gi, " ");
  name = name.replace(/[\s,.:;-]+$/g, "").replace(/^[\s,.:;-]+/g, "").replace(/\s+/g, " ");
  if (!name || name.length < 2) return null;
  if (/^[0-9\s.,₹]+$/.test(name)) return null;
  return name.slice(0, 80);
}

export function findCounterparty(lines: string[]): { name: string | null; direction: ImportDirection } {
  for (const line of lines) {
    for (const { re, direction } of COUNTERPARTY_PATTERNS) {
      const match = line.match(re);
      if (!match) continue;
      const name = cleanCounterpartyName(match[1]);
      if (name) return { name, direction };
    }
  }
  // "To" on one line, the name on the next (PhonePe / Paytm detail layouts).
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (/^(?:paid to|to|payee)$/i.test(lines[i])) {
      const name = cleanCounterpartyName(lines[i + 1]);
      if (name) return { name, direction: "expense" };
    }
    if (/^(?:received from|from|payer)$/i.test(lines[i])) {
      const name = cleanCounterpartyName(lines[i + 1]);
      if (name) return { name, direction: "income" };
    }
  }
  return { name: null, direction: "unknown" };
}

// ── Payer account hint and remark ────────────────────────────────────────────

const ACCOUNT_HINT_RE = /\b(?:paid by|debited from|from|using|via|account)\s*[:\-]?\s*((?:[A-Za-z&. ]+?)\s*(?:bank|a\/c|account|card)?\s*(?:x+|\*+|•+|X+)?\s*-?\s*\d{4})\b/i;

export function findAccountHint(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const match = line.match(ACCOUNT_HINT_RE);
    if (match) return match[1].replace(/\s+/g, " ").trim();
    // "Paid by" on one line, "HDFC Bank ****1234" on the next.
    if (/^(?:paid by|debited from|paid from|from account)$/i.test(line) && lines[i + 1] && /\d{4}\b/.test(lines[i + 1])) {
      return lines[i + 1];
    }
  }
  return null;
}

const NOTE_RE = /^(?:remarks?|note|message|description|comment|purpose)\s*[:\-]\s*(.+)/i;

export function findNote(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(NOTE_RE);
    if (match && match[1].trim()) return match[1].trim().slice(0, 140);
    if (/^(?:remarks?|note|message)$/i.test(lines[i]) && lines[i + 1]) return lines[i + 1].slice(0, 140);
  }
  return null;
}

// ── Payment app ──────────────────────────────────────────────────────────────

export function detectPaymentApp(text: string): UpiPaymentApp {
  if (/\b(?:google\s*pay|g\s*pay|gpay)\b|gpay\.app\.goo\.gl|pay\.google\.com|google\s+transaction\s+id/i.test(text)) return "google_pay";
  if (/\bphone\s*pe\b|phonepe|phon\.pe|\bT\d{19,22}\b/i.test(text)) return "phonepe";
  if (/\bpaytm\b/i.test(text)) return "paytm";
  if (/\bbhim\b/i.test(text)) return "bhim";
  if (/\bamazon\s*pay\b|amazonpay|\bapay\b/i.test(text)) return "amazon_pay";
  if (/\bwhatsapp\b/i.test(text)) return "whatsapp";
  if (/\bcred\b|cred\.club/i.test(text)) return "cred";
  if (/super\.money|\bsupermoney\b|\bsuper\s+money\b/i.test(text)) return "super_money";
  if (/\bnavi\b|navi\.com/i.test(text)) return "navi";
  if (/\bpop\s*(?:upi|club|pay|app)\b|popclub|\bpop\s*coins?\b/i.test(text)) return "pop";
  // Last: "slice" is also a bank account name on other apps' receipts ("Debited from slice XXXX5365").
  if (/\bslice\b/i.test(text)) return "slice";
  return "unknown";
}
