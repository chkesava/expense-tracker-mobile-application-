/**
 * SPENDLY-683 — Group Funds data contract (epic SPENDLY-678).
 *
 * A group fund is money the user holds for other people (a Dokra pool, a
 * committee kitty). It sits in the user's real bank or cash accounts, so it
 * moves real balances, but it is never the user's income, expense or wealth.
 *
 * Two stores, both under `users/{uid}`:
 *   - `groupFunds/{fundId}`       — the pool: purposes, members and the stored
 *     running totals. The UI reads these totals; it never adds events up.
 *   - `groupFundEvents/{eventId}` — the append-only history. The event id is
 *     the client idempotency key. Events are never updated or deleted; a
 *     mistake is undone by a `reversal` event.
 *
 * Money that moves a real account also writes one `accountEntries` row per
 * account leg (source `group_fund_*`, fixed id derived from the event id), in
 * the same batch. That row is what moves `currentBalance`, so the account is
 * credited or debited exactly once and the balance rebuild sees it.
 *
 * Invariant (checked by `reconcileGroupFund`):
 *   stored totals == rebuildGroupFundTotals(events)
 *   held = opening + contributions + transfersIn − payouts − transfersOut
 *
 * Full design: docs/SPENDLY-678-group-funds.md
 */

/** Persisted ids — append only, never rename. Missing `status` means active. */
export const GROUP_FUND_STATUSES = ["active", "archived"] as const;
export type GroupFundStatus = (typeof GROUP_FUND_STATUSES)[number];

/** Persisted ids — append only, never rename. */
export const GROUP_FUND_CADENCES = ["monthly", "adhoc"] as const;
export type GroupFundCadence = (typeof GROUP_FUND_CADENCES)[number];

/** Persisted ids — append only, never rename. */
export const GROUP_FUND_EVENT_KINDS = [
  /** Money already held when tracking started. No account leg: it is already in the balance. */
  "opening",
  /** A member paid in. Credits the receiving account. */
  "contribution",
  /** Paid to the centre / recipient. Debits the paying account. */
  "payout",
  /** Moved between purposes of one fund. No account leg. Always written as a pair. */
  "transfer_out",
  "transfer_in",
  /** Held money moved from one of the user's accounts to another. Debit + credit legs. */
  "account_move",
  /** Undoes one earlier event, including its account legs. */
  "reversal",
  /**
   * Group Loan Phase 3A: the bank's actual loan amount, received into the
   * loan's proceeds purpose. Credits the account. Accepted by firestore.rules
   * from Phase 3A on (docs/GROUP_LOAN_PHASE_3A.md).
   */
  "loan_disbursement",
  /** The group paying an organiser advance back from held money. No account leg. */
  "advance_repayment",
] as const;
export type GroupFundEventKind = (typeof GROUP_FUND_EVENT_KINDS)[number];

/**
 * @deprecated Kept for reference only. These two kinds are now part of
 * `GROUP_FUND_EVENT_KINDS` (Phase 3A). Phase 3A.3 removed the third,
 * `organiser_advance`: an advance is now the `advanceAmount` field on the
 * repayment `payout` event itself (docs/GROUP_LOAN_PHASE_3A_3.md), never a
 * separate event — this alias is no longer a separate "pending" list.
 */
export const GROUP_FUND_LOAN_EVENT_KINDS = ["loan_disbursement", "advance_repayment"] as const;
export type GroupFundLoanEventKind = (typeof GROUP_FUND_LOAN_EVENT_KINDS)[number];

/**
 * Group Loan Phase 2.1 — what a loan's purpose is for. Persisted ids.
 *   proceeds  — the bank's disbursement, then handed out
 *   repayment — member dues, then paid to the bank
 *   savings   — optional internal thrift; never reduces the loan
 */
export const GROUP_FUND_LOAN_ROLES = ["proceeds", "repayment", "savings"] as const;
export type GroupFundLoanRole = (typeof GROUP_FUND_LOAN_ROLES)[number];

export const GROUP_FUND_SCHEMA_VERSION = 1;

export const GROUP_FUND_LIMITS = {
  /** Mirrors the rules' bounded amount (0 < v < 1e9). */
  maxAmount: 999_999_999,
  nameMax: 60,
  notesMax: 500,
  noteMax: 500,
  recipientMax: 80,
  referenceMax: 80,
  maxPurposes: 20,
  maxMembers: 200,
  /** SPENDLY-752: accounts one payout may draw held money from (rules mirror it). */
  maxHeldDrawAccounts: 20,
} as const;

export interface GroupFundPurpose {
  id: string;
  name: string;
  cadence: GroupFundCadence;
  /** Per member per period (monthly) or once (adhoc). Pending is shown only when set. */
  expectedPerMember?: number;
  target?: number;
  archived?: boolean;
  /**
   * Group Loan Phase 2: set on a purpose a loan created (the loan's id).
   * Fixed at creation; an edit can't add, change or remove it.
   */
  loanId?: string;
  /** Group Loan Phase 2.1: the purpose's job in its loan. Missing with `loanId` = repayment (Phase 2). */
  loanRole?: GroupFundLoanRole;
}

export interface GroupFundMember {
  id: string;
  name: string;
  archived?: boolean;
  /** SPENDLY-688: first month (YYYY-MM) this member owes. Missing = from the fund's start. */
  joinedPeriod?: string;
  /** SPENDLY-688: first month (YYYY-MM) this member no longer owes. Missing = still owes. */
  leftPeriod?: string;
}

/**
 * Running totals, net of reversals (a reversed contribution lowers
 * `contributions`; the reversal itself stays visible in the history).
 */
export interface GroupFundTotals {
  opening: number;
  contributions: number;
  payouts: number;
  transfersIn: number;
  transfersOut: number;
  /**
   * Group Loan Phase 2.1 — optional buckets, missing (= 0) on every fund
   * without a loan, so existing documents stay valid. Created by increment().
   */
  loanDisbursed?: number;
  advances?: number;
  advancesRepaid?: number;
  /**
   * opening + contributions + transfersIn − payouts − transfersOut
   *   + loanDisbursed + advances − advancesRepaid.
   */
  held: number;
}

export interface GroupFund {
  id: string;
  name: string;
  notes?: string;
  status?: GroupFundStatus;
  /**
   * SPENDLY-688: first month (YYYY-MM) of collection. Months before it are
   * never pending. Missing (older funds) = the month the fund was created.
   */
  startPeriod?: string;
  purposes: GroupFundPurpose[];
  members: GroupFundMember[];
  totals: GroupFundTotals;
  byPurpose: Record<string, GroupFundTotals>;
  /** Held money per real account, for reconciliation. Opening money without an account is not here. */
  heldByAccount: Record<string, number>;
  /**
   * Group Loan Phase 2: the fund's one active loan (`groupFundLoans/{id}`).
   * Missing or null = no active loan. Set and cleared by config-style writes
   * (literal `version`), so two devices can't both start a loan.
   */
  activeLoanId?: string | null;
  schemaVersion?: number;
  /** +1 on every write. Config edits write a literal next value, so a stale edit is rejected. */
  version?: number;
  lastEventId?: string;
  createdAtMs?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GroupFundEvent {
  id: string;
  fundId: string;
  kind: GroupFundEventKind;
  /** Always positive. The kind gives the direction. */
  amount: number;
  purposeId: string;
  /** Local date the money moved (YYYY-MM-DD). */
  date: string;
  /** YYYY-MM the contribution counts for (defaults to the date's month). */
  period?: string;
  memberId?: string;
  /** contribution / payout / opening: the account. account_move: the source account. */
  accountId?: string;
  /** account_move only: the destination account. */
  toAccountId?: string;
  /**
   * SPENDLY-752 — payout, and the reversal of one: how much of the fund's held
   * money each account gave up (positive amounts). The paying account gives
   * up what it holds first; the rest comes from the fund's other accounts
   * (`allocatePayoutDraw`). Missing on payouts saved before 752.
   */
  heldDraw?: Record<string, number>;
  /** Ids of the `accountEntries` rows this event wrote. */
  accountEntryIds?: string[];
  /**
   * SPENDLY-700: recorded after the fact for money that was already in (or
   * already out of) the account balance. Counts for the member, month and
   * fund totals, but writes no account entry, so no balance moves again.
   * `accountId`, when set, only says where the money sits.
   */
  attributionOnly?: boolean;
  recipient?: string;
  reference?: string;
  note?: string;
  /** transfer_out / transfer_in: the id shared by both halves (the transfer_out id). */
  transferPairId?: string;
  /** reversal: the event it undoes. */
  reversalOf?: string;
  /** reversal: a copy of the undone event's kind, so totals can be rebuilt from this row alone. */
  reversedKind?: Exclude<GroupFundEventKind, "reversal">;
  /**
   * Group Loan Phase 2. A contribution with `loanId` is a member's loan dues;
   * a payout with `loanId` is an actual bank repayment and also carries
   * `principalPart` + `interestPart` (= `amount`). A reversal copies all three.
   */
  loanId?: string;
  principalPart?: number;
  interestPart?: number;
  /**
   * Group Loan Phase 2.1/3A: on the NEW payout of a closed-loan repayment
   * correction (`buildLoanRepaymentCorrection`), the id of the repayment
   * event it replaces. Firestore rules use this to find the correction's
   * companion reversal (`rev_<correctionOf>`) in the same batch, the same way
   * a transfer pair is found through `transferPairId`.
   */
  correctionOf?: string;
  /**
   * Group Loan Phase 3A: on that same NEW payout, a copy of the split it
   * replaces (the original repayment's `principalPart`/`interestPart`).
   * Firestore rules check this copy against the companion reversal's own
   * split (which independently must match the original exactly) so the
   * loan's net principal/interest delta can be read straight off this one
   * event — no second document read needed just to net the correction out.
   */
  correctedPrincipalPart?: number;
  correctedInterestPart?: number;
  /**
   * Phase 3A.3: on a bank-repayment `payout` (or its reversal, a copy), how
   * much of `amount` the organiser covered from their own money because the
   * members' dues didn't cover it. Replaces the Phase 2.1 `organiser_advance`
   * event: the same repayment batch no longer needs a companion event, so
   * Firestore validates it in one pass instead of two. Missing or 0 = no
   * advance. Never more than `amount`.
   */
  advanceAmount?: number;
  actorUid: string;
  createdAtMs: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}
