/**
 * SPENDLY-809 (device QA 2026-12-31): which Spendly account a receipt's
 * "Debited from" / "Paid by" line points at.
 *
 * Receipts print the payer side loosely: "slice XXXX5365", "HDFC Bank
 * ****1234", "From: ICICI Bank - 5678", "Paid via CRED · HDFC Credit Card".
 * Users name accounts loosely too ("Slice Savings", "HDFC CC"). So the match
 * is fuzzy and scored, savings and credit card of the same bank are told
 * apart, a remembered choice always wins, and anything short of a clear win
 * asks the user instead of guessing.
 */

export type MatchableAccountKind = "bank" | "credit" | "cash" | "wallet" | "other";

export interface MatchableAccount {
  id: string;
  name: string;
  last4?: string;
  institutionName?: string;
  institutionId?: string;
  kind?: MatchableAccountKind;
}

export interface ParsedAccountHint {
  /** Lower-cased words of the hint with masks, digits and noise removed. */
  tokens: string[];
  last4: string | null;
  /** What the hint says about the product, when it says anything. */
  kind: "bank" | "credit" | null;
  /** The hint, normalised, for remembering a user's choice. */
  key: string;
}

export interface AccountCandidate {
  id: string;
  score: number;
  /** Why it scored, for the picker's subtitle ("last 4 digits match", "same bank"). */
  reasons: string[];
}

export interface AccountMatchResult {
  /** The account to pre-select, or null when the user must choose. */
  accountId: string | null;
  /** True when the screen must ask; `candidates` are then offered first. */
  needsUserChoice: boolean;
  candidates: AccountCandidate[];
  hint: ParsedAccountHint | null;
}

const NOISE = new Set([
  "bank", "a", "ac", "acc", "account", "the", "from", "paid", "by", "via", "using", "debited", "with", "upi", "ltd", "limited", "pvt", "co", "and", "of",
  // Product words carry the kind, not the bank.
  "credit", "card", "cc", "savings", "saving", "current", "salary", "debit", "ending", "no", "number", "xxxx",
]);
const CREDIT_WORDS = /\b(credit\s*card|credit|cc)\b/i;
const BANK_WORDS = /\b(savings?|saving|current|salary|bank|debit|a\/c|account)\b/i;

export function foldToken(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function parseAccountHint(hint: string | null | undefined): ParsedAccountHint | null {
  if (!hint) return null;
  const raw = hint.replace(/ /g, " ").trim();
  if (!raw) return null;
  // The last run of exactly 4 digits; a longer number is an id, not an account.
  const fours = raw.match(/(?<!\d)\d{4}(?!\d)/g);
  const last4 = fours ? fours[fours.length - 1] : null;
  const kind = CREDIT_WORDS.test(raw) ? "credit" : BANK_WORDS.test(raw) ? "bank" : null;
  const tokens = raw
    .replace(/[xX*•·]{2,}\s*-?\s*\d{4}/g, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .split(/[^a-zA-Z0-9]+/)
    .map(foldToken)
    .filter((t) => t.length >= 2 && !NOISE.has(t) && !/^\d+$/.test(t));
  const key = [...new Set(tokens)].sort().join("_") + (last4 ? `|${last4}` : "");
  if (tokens.length === 0 && !last4) return null;
  return { tokens, last4, kind, key };
}

function accountTokens(account: MatchableAccount): string[] {
  const text = `${account.name} ${account.institutionName ?? ""} ${(account.institutionId ?? "").replace(/_/g, " ")}`;
  return text
    .split(/[^a-zA-Z0-9]+/)
    .map(foldToken)
    .filter((t) => t.length >= 2 && !NOISE.has(t) && !/^\d+$/.test(t));
}

/** Elastic-ish token match: equal, prefix of each other (≥4 chars), or one typo apart (≥5 chars). */
function tokensAlike(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (a.length >= 5 && b.length >= 5 && Math.abs(a.length - b.length) <= 1) return editDistanceAtMostOne(a, b);
  return false;
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a.length === b.length) {
    let diff = 0;
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i] && ++diff > 1) return false;
    return true;
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i += 1;
      j += 1;
    } else {
      if (skipped) return false;
      skipped = true;
      j += 1;
    }
  }
  return true;
}

function accountLast4(account: MatchableAccount): string | null {
  if (account.last4 && /^\d{4}$/.test(account.last4)) return account.last4;
  const inName = account.name.match(/(\d{4})\b(?!\d)/g);
  return inName ? inName[inName.length - 1] : null;
}

export function scoreAccount(hint: ParsedAccountHint, account: MatchableAccount): AccountCandidate {
  const reasons: string[] = [];
  let score = 0;
  const last4 = accountLast4(account);
  if (hint.last4 && last4) {
    if (hint.last4 === last4) {
      score += 60;
      reasons.push("last 4 digits match");
    } else {
      // Different digits: probably another account at the same bank. Keep the
      // bank match as a lower-ranked candidate so the user sees it first, but
      // never below the "clear win" line.
      score -= 20;
    }
  }
  const mine = accountTokens(account);
  const matched = hint.tokens.filter((t) => mine.some((m) => tokensAlike(t, m)));
  if (matched.length > 0) {
    score += Math.min(2, matched.length) * 30;
    reasons.push("same bank");
  }
  // The product only refines a bank or last-four match; "Bank" alone never picks an account.
  const related = score > 0;
  if (related && hint.kind && account.kind && (account.kind === "bank" || account.kind === "credit")) {
    if (hint.kind === account.kind) {
      score += 15;
      reasons.push(hint.kind === "credit" ? "credit card" : "savings account");
    } else {
      score -= 25;
    }
  } else if (related && !hint.kind && account.kind === "bank") {
    // UPI debits come from a bank account far more often than a credit card.
    score += 5;
  }
  return { id: account.id, score, reasons };
}

/**
 * Decides, or declines to. Clear win = a positive score that leads the
 * runner-up by at least 20; otherwise the user picks from the candidates.
 */
export function matchAccountForHint(
  hintText: string | null | undefined,
  accounts: readonly MatchableAccount[],
  remembered: Readonly<Record<string, string>> = {},
): AccountMatchResult {
  const hint = parseAccountHint(hintText);
  if (!hint) return { accountId: null, needsUserChoice: accounts.length > 1, candidates: [], hint: null };

  const rememberedId = remembered[hint.key];
  if (rememberedId && accounts.some((a) => a.id === rememberedId)) {
    return { accountId: rememberedId, needsUserChoice: false, candidates: [{ id: rememberedId, score: 100, reasons: ["you chose this before"] }], hint };
  }

  const candidates = accounts
    .map((account) => scoreAccount(hint, account))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);

  if (candidates.length === 0) return { accountId: null, needsUserChoice: accounts.length > 0, candidates: [], hint };
  const [best, second] = candidates;
  const clear = best.score >= 30 && (!second || best.score - second.score >= 20);
  return { accountId: clear ? best.id : null, needsUserChoice: !clear, candidates, hint };
}
