/**
 * SPENDLY-683 — every Group Funds write, as a pure plan (epic SPENDLY-678).
 *
 * A builder validates one user action against the fund as this device sees it
 * and returns a `GroupFundWritePlan`: the fund fields to write, the signed
 * total increments, how `version` moves, the append-only events, the
 * `accountEntries` rows and the balance legs. `groupFundWritePlanToOps` turns
 * the fund/event/entry part into `MutationOp[]`; the store (SPENDLY-684) adds
 * the account balance ops for `balanceLegs` through `journalBalanceOps`, and
 * commits everything as one `commitMutations` batch.
 *
 * Accounting (docs/SPENDLY-678-group-funds.md):
 *   - A contribution credits the receiving account; a payout debits the paying
 *     account. Each is one `accountEntries` row (source `group_fund_*`), so the
 *     real balance moves exactly once and the balance rebuild sees it.
 *   - Nothing here writes an expense, an income, a dashboard summary or a
 *     transfer document. Group money is never the user's income or spending.
 *   - Opening balances and purpose-to-purpose transfers move no account.
 *
 * Concurrency: money events write `increment()` for every total and
 * `version: increment(1)`, so two devices' contributions both apply. Config
 * edits write a literal `version: base + 1`, so a stale edit is rejected by
 * rules instead of overwriting the other device's change.
 *
 * Idempotency: the caller mints `ctx.eventId` once per user submit and reuses
 * it on retry. Every other id is derived from it (`gf_<eventId>`,
 * `<eventId>__in`, `rev_<eventId>`, `gf_rev_…`). Events are create-only in
 * rules, so a replayed batch fails as a whole instead of applying twice, and
 * the same event can only ever be reversed once.
 */

import type { AccountEntrySource } from "../types/expense";
import {
  GROUP_FUND_LIMITS,
  GROUP_FUND_SCHEMA_VERSION,
  type GroupFund,
  type GroupFundEvent,
  type GroupFundEventKind,
  type GroupFundMember,
  type GroupFundPurpose,
  type GroupFundStatus,
} from "../types/groupFund";
import {
  GROUP_LOAN_LIMITS,
  GROUP_LOAN_METHODS,
  GROUP_LOAN_SCHEMA_VERSION,
  type GroupLoan,
  type GroupLoanMode,
} from "../types/groupFundLoan";
import type { MutationOp } from "../types/mutations";
import type { BalanceLeg } from "./ledgerAccountDeltas";
import {
  allocatePayoutDraw,
  groupFundEventEffect,
  reversedGroupFundEventIds,
  type GroupFundEffect,
} from "./groupFundMath";
import {
  cleanGroupFundText,
  emptyGroupFundTotals,
  findMember,
  findPurpose,
  groupFundStatus,
  isGroupFundStatus,
  isSafeKey,
  memberOwesIn,
  purposeLoanRole,
  validateDate,
  validateFundName,
  validateGroupFundAmount,
  validateMembers,
  validateOptionalText,
  validatePeriod,
  validatePurposes,
  type GroupFundIssue,
} from "./groupFundModel";
import {
  allocationFor,
  appendGroupLoanAllocation,
  emptyGroupLoanTotals,
  initialGroupLoanAllocation,
  projectGroupLoan,
  scheduleRowFor,
  validateGroupLoanRepayment,
} from "./groupLoanMath";
import { roundMoney } from "./money";

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export type GroupFundWriteContext = {
  uid: string;
  nowMs: number;
  /** Minted once per user submit; reused on retry. */
  eventId: string;
};

export type GroupFundVersionMode =
  | { kind: "increment" }
  /** Literal next version — a stale edit is rejected by rules. */
  | { kind: "expect"; next: number };

export type GroupFundAccountEntry = {
  id: string;
  accountId: string;
  amount: number;
  direction: "credit" | "debit";
  date: string;
  note?: string;
  source: AccountEntrySource;
  linkedGroupFundId: string;
  linkedGroupFundEventId: string;
  reversalOf?: string;
  transferId?: string;
};

/**
 * Group Loan Phase 2: the loan document's part of a write, committed in the
 * same batch as the fund, its events and account entries.
 */
export type GroupFundLoanWrite = {
  loanId: string;
  /** `create` writes `fields` as the whole new document (create-only in rules, Phase 3). */
  mode: "create" | "update";
  /** Plain values (no sentinels). */
  fields: Record<string, unknown>;
  /** Field path → signed amount, applied as increment() on update (loan totals). */
  increments: Record<string, number>;
  /** Ignored on create (`fields.version` is 1). */
  version: GroupFundVersionMode;
};

export type GroupFundWritePlan = {
  fundId: string;
  /** `none`: the fund document isn't written (a loan-only change). */
  mode: "create" | "update" | "none";
  /** Plain values (no sentinels). Never contains totals on update. */
  fields: Record<string, unknown>;
  /** Field path → signed amount, applied as increment() on update. */
  increments: Record<string, number>;
  version: GroupFundVersionMode;
  events: GroupFundEvent[];
  accountEntries: GroupFundAccountEntry[];
  /** Signed, dated account balance changes, one per account entry. */
  balanceLegs: BalanceLeg[];
  /** Group Loan Phase 2: the loan document write, when the action touches a loan. */
  loan?: GroupFundLoanWrite;
  nowMs: number;
};

export type GroupFundWriteResult =
  | { ok: true; plan: GroupFundWritePlan }
  | { ok: false; issues: GroupFundIssue[] };

const fail = (...issues: GroupFundIssue[]): GroupFundWriteResult => ({ ok: false, issues });

function stripUndefined<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = v;
  return out as T;
}

function optionalText(value: string | undefined): string | undefined {
  const clean = cleanGroupFundText(value);
  return clean ? clean : undefined;
}

/** Field-path increments for one event's effect on its purpose. */
function effectIncrements(purposeId: string, effect: GroupFundEffect): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (path: string, delta: number) => {
    if (delta === 0) return;
    out[path] = roundMoney((out[path] ?? 0) + delta);
  };
  for (const [bucket, delta] of Object.entries(effect.buckets)) {
    add(`totals.${bucket}`, delta as number);
    add(`byPurpose.${purposeId}.${bucket}`, delta as number);
  }
  add("totals.held", effect.heldDelta);
  add(`byPurpose.${purposeId}.held`, effect.heldDelta);
  for (const [accountId, delta] of Object.entries(effect.accountDeltas)) add(`heldByAccount.${accountId}`, delta);
  return out;
}

function mergeIncrements(...parts: Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of parts) {
    for (const [k, v] of Object.entries(part)) out[k] = roundMoney((out[k] ?? 0) + v);
  }
  for (const [k, v] of Object.entries(out)) if (v === 0) delete out[k];
  return out;
}

function purposeHeld(fund: GroupFund, purposeId: string): number {
  return fund.byPurpose?.[purposeId]?.held ?? 0;
}

function accountHeld(fund: GroupFund, accountId: string): number {
  return fund.heldByAccount?.[accountId] ?? 0;
}

/**
 * SPENDLY-752: the accounts a payout takes held money from, as this device
 * sees the fund (`allocatePayoutDraw`). Stored on the event so the fund's
 * increments, a rebuild and a later reversal all use the same split. Always
 * stored, even empty (no account holds anything for the fund): a payout
 * without `heldDraw` is read as a pre-752 one.
 */
function heldDrawFor(fund: GroupFund, accountId: string, amount: number): Record<string, number> {
  return allocatePayoutDraw(fund.heldByAccount, accountId, amount);
}

/**
 * A payout's reversal gives back exactly what the payout drew. A payout saved
 * before SPENDLY-752 has no draw; it took everything from its own account, so
 * its reversal gives everything back there (stated, so a rebuild agrees).
 */
function reversalHeldDraw(target: GroupFundEvent): Record<string, number> | undefined {
  if (target.kind !== "payout") return undefined;
  if (target.heldDraw) return { ...target.heldDraw };
  return target.accountId ? { [target.accountId]: target.amount } : undefined;
}

function moneyPlan(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  events: GroupFundEvent[],
  accountEntries: GroupFundAccountEntry[]
): GroupFundWritePlan {
  const increments = mergeIncrements(
    ...events.map((e) => effectIncrements(e.purposeId, groupFundEventEffect(e)))
  );
  const balanceLegs: BalanceLeg[] = accountEntries.map((entry) => ({
    accountId: entry.accountId,
    amountDelta: entry.direction === "credit" ? entry.amount : -entry.amount,
    date: entry.date,
  }));
  // Rules check that the linked event's purpose stays ≥ 0, so link the event
  // that takes money out of a purpose when there is one (a transfer's source).
  const linked = events.find((e) => groupFundEventEffect(e).heldDelta < 0) ?? events[events.length - 1];
  return {
    fundId: fund.id,
    mode: "update",
    fields: { lastEventId: linked.id },
    increments,
    version: { kind: "increment" },
    events,
    accountEntries,
    balanceLegs,
    nowMs: ctx.nowMs,
  };
}

function newEvent(
  ctx: GroupFundWriteContext,
  fundId: string,
  partial: Omit<GroupFundEvent, "fundId" | "actorUid" | "createdAtMs" | "id"> & { id?: string }
): GroupFundEvent {
  return stripUndefined({
    ...partial,
    id: partial.id ?? ctx.eventId,
    fundId,
    actorUid: ctx.uid,
    createdAtMs: ctx.nowMs,
  }) as GroupFundEvent;
}

/** Common checks for any event that moves money in a fund. */
function checkMoneyInput(
  fund: GroupFund,
  input: { purposeId: string; amount: number; date: string; note?: string },
  { allowArchivedPurpose = false } = {}
): GroupFundIssue[] {
  if (groupFundStatus(fund) === "archived") return ["fund_archived"];
  const purpose = findPurpose(fund, input.purposeId);
  if (!purpose) return ["purpose_unknown"];
  if (purpose.archived && !allowArchivedPurpose) return ["purpose_archived"];
  return [
    ...validateGroupFundAmount(input.amount),
    ...validateDate(input.date),
    ...validateOptionalText(input.note, GROUP_FUND_LIMITS.noteMax, "note_too_long"),
  ];
}

// ---------------------------------------------------------------------------
// Fund create / edit
// ---------------------------------------------------------------------------

export type GroupFundConfigInput = {
  name: string;
  notes?: string;
  /** SPENDLY-688: first month of collection (YYYY-MM). */
  startPeriod?: string;
  purposes: GroupFundPurpose[];
  members: GroupFundMember[];
};

function cleanPurposes(purposes: readonly GroupFundPurpose[]): GroupFundPurpose[] {
  return purposes.map((p) =>
    stripUndefined({
      id: p.id,
      name: cleanGroupFundText(p.name),
      cadence: p.cadence,
      expectedPerMember: p.expectedPerMember,
      target: p.target,
      archived: p.archived ? true : undefined,
      loanId: p.loanId || undefined,
      loanRole: p.loanId ? p.loanRole : undefined,
    })
  );
}

function cleanMembers(members: readonly GroupFundMember[]): GroupFundMember[] {
  return members.map((m) =>
    stripUndefined({
      id: m.id,
      name: cleanGroupFundText(m.name),
      archived: m.archived ? true : undefined,
      joinedPeriod: m.joinedPeriod || undefined,
      leftPeriod: m.leftPeriod || undefined,
    })
  );
}

function validateConfig(input: GroupFundConfigInput): GroupFundIssue[] {
  return [
    ...validateFundName(input.name),
    ...validateOptionalText(input.notes, GROUP_FUND_LIMITS.notesMax, "notes_too_long"),
    ...validatePeriod(input.startPeriod),
    ...validatePurposes(input.purposes),
    ...validateMembers(input.members),
  ];
}

export function buildCreateGroupFund(
  ctx: GroupFundWriteContext,
  fundId: string,
  input: GroupFundConfigInput
): GroupFundWriteResult {
  if (!isSafeKey(fundId)) return fail("id_invalid");
  const issues = validateConfig(input);
  if (issues.length > 0) return { ok: false, issues };
  const fields = stripUndefined({
    name: cleanGroupFundText(input.name),
    notes: optionalText(input.notes),
    startPeriod: input.startPeriod || undefined,
    status: "active" as GroupFundStatus,
    purposes: cleanPurposes(input.purposes),
    members: cleanMembers(input.members),
    totals: emptyGroupFundTotals(),
    byPurpose: {},
    heldByAccount: {},
    schemaVersion: GROUP_FUND_SCHEMA_VERSION,
    version: 1,
    createdAtMs: ctx.nowMs,
  });
  return {
    ok: true,
    plan: {
      fundId,
      mode: "create",
      fields,
      increments: {},
      version: { kind: "expect", next: 1 },
      events: [],
      accountEntries: [],
      balanceLegs: [],
      nowMs: ctx.nowMs,
    },
  };
}

export type GroupFundEditPatch = Partial<GroupFundConfigInput> & { status?: GroupFundStatus };

/**
 * Edits name, notes, purposes, members or status. Purposes and members are
 * never removed — they are archived — because events keep pointing at them.
 */
export function buildEditGroupFund(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  patch: GroupFundEditPatch
): GroupFundWriteResult {
  // Group Loan Phase 2: a purpose's `loanId` is fixed at loan creation. An
  // edit keeps the stored link whatever the form sends, and can't add one.
  const patchPurposes = patch.purposes?.map((p) => {
    const stored = fund.purposes.find((q) => q.id === p.id);
    return { ...p, loanId: stored?.loanId, loanRole: stored?.loanRole };
  });
  const next: GroupFundConfigInput = {
    name: patch.name ?? fund.name,
    notes: patch.notes ?? fund.notes,
    startPeriod: patch.startPeriod ?? fund.startPeriod,
    purposes: patchPurposes ?? fund.purposes,
    members: patch.members ?? fund.members,
  };
  const issues = validateConfig(next);
  if (patch.status !== undefined && !isGroupFundStatus(patch.status)) issues.push("no_change");
  if (patch.purposes && fund.purposes.some((p) => !patch.purposes!.some((q) => q.id === p.id))) {
    issues.push("purpose_invalid");
  }
  if (patch.members && fund.members.some((m) => !patch.members!.some((q) => q.id === m.id))) {
    issues.push("member_invalid");
  }
  // The active loan's purposes stay unarchived, keep their cadence and have no
  // expected amount (dues and savings come from the loan's allocation).
  for (const p of patchPurposes ?? []) {
    if (!p.loanId || p.loanId !== fund.activeLoanId) continue;
    const stored = fund.purposes.find((q) => q.id === p.id);
    if (p.archived || p.expectedPerMember !== undefined || p.cadence !== stored?.cadence) issues.push("loan_purpose_locked");
  }
  if (issues.length > 0) return { ok: false, issues };

  const fields: Record<string, unknown> = {};
  if (patch.name !== undefined && cleanGroupFundText(patch.name) !== fund.name) {
    fields.name = cleanGroupFundText(patch.name);
  }
  if (patch.notes !== undefined && cleanGroupFundText(patch.notes) !== (fund.notes ?? "")) {
    fields.notes = cleanGroupFundText(patch.notes);
  }
  if (patch.startPeriod !== undefined && patch.startPeriod !== (fund.startPeriod ?? "")) {
    fields.startPeriod = patch.startPeriod;
  }
  if (patchPurposes) {
    const cleaned = cleanPurposes(patchPurposes);
    if (JSON.stringify(cleaned) !== JSON.stringify(cleanPurposes(fund.purposes))) fields.purposes = cleaned;
  }
  if (patch.members) {
    const cleaned = cleanMembers(patch.members);
    if (JSON.stringify(cleaned) !== JSON.stringify(cleanMembers(fund.members))) fields.members = cleaned;
  }
  if (patch.status !== undefined && patch.status !== groupFundStatus(fund)) fields.status = patch.status;
  if (Object.keys(fields).length === 0) return fail("no_change");
  return {
    ok: true,
    plan: {
      fundId: fund.id,
      mode: "update",
      fields,
      increments: {},
      version: { kind: "expect", next: (fund.version ?? 0) + 1 },
      events: [],
      accountEntries: [],
      balanceLegs: [],
      nowMs: ctx.nowMs,
    },
  };
}

// ---------------------------------------------------------------------------
// Money events
// ---------------------------------------------------------------------------

export const groupFundEntryId = (eventId: string, suffix = "") => `gf_${eventId}${suffix}`;
export const groupFundReversalId = (eventId: string) => `rev_${eventId}`;
/** `gf_<x>` → `gf_rev_<x>`, so each original entry has exactly one possible reversal. */
export const groupFundReversalEntryId = (entryId: string) => `gf_rev_${entryId.replace(/^gf_/, "")}`;
export const groupFundTransferInId = (eventId: string) => `${eventId}__in`;

function entryNote(fund: GroupFund, purpose: GroupFundPurpose, who?: string): string {
  return who ? `${who} — ${fund.name} · ${purpose.name}` : `${fund.name} · ${purpose.name}`;
}

export type ContributionInput = {
  purposeId: string;
  memberId: string;
  amount: number;
  date: string;
  /** YYYY-MM the contribution counts for. Defaults to the date's month. */
  period?: string;
  accountId: string;
  note?: string;
  /**
   * Group Loan Phase 2: set when this is a member's loan dues. It must name
   * the fund's loan (passed as `loan`), go to the loan's purpose and come from
   * a member of that month's approved allocation.
   */
  loanId?: string;
};

/**
 * Group Loan Phase 2: checks for a contribution toward a loan purpose. With no
 * `loanId` and a non-loan purpose this returns nothing, so ordinary
 * contributions behave exactly as before. Partial and repeat payments are
 * fine; dues never touch the loan's principal.
 */
function loanDuesIssues(
  fund: GroupFund,
  input: { purposeId: string; memberId: string; period: string; loanId?: string },
  loan: GroupLoan | null | undefined
): GroupFundIssue[] {
  const role = purposeLoanRole(findPurpose(fund, input.purposeId));
  if (!input.loanId) {
    // Savings and ordinary purposes take ordinary contributions.
    if (role === "repayment") return ["loan_required"];
    if (role === "proceeds") return ["loan_proceeds_bank_only"];
    return [];
  }
  if (!loan || loan.id !== input.loanId || loan.fundId !== fund.id) return ["loan_unknown"];
  if (loan.status !== "active") return ["loan_closed"];
  if (input.purposeId !== loan.purposeId) return ["loan_purpose_mismatch"];
  if (!scheduleRowFor(loan, input.period)) return ["loan_period_outside_schedule"];
  const allocation = allocationFor(loan, input.period);
  if (!allocation) return ["allocation_missing"];
  if (!allocation.memberIds.includes(input.memberId)) return ["member_not_in_allocation"];
  return [];
}

export function buildContribution(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: ContributionInput,
  /** Group Loan Phase 2: the loan named by `input.loanId`, loaded from Firestore. */
  loan?: GroupLoan | null
): GroupFundWriteResult {
  const issues = checkMoneyInput(fund, input);
  if (!input.memberId) issues.push("member_required");
  else {
    const member = findMember(fund, input.memberId);
    if (!member) issues.push("member_unknown");
    else if (member.archived) issues.push("member_archived");
  }
  if (!isSafeKey(input.accountId)) issues.push("account_required");
  issues.push(...validatePeriod(input.period));
  if (issues.length === 0) {
    const period = input.period ?? input.date.slice(0, 7);
    issues.push(...loanDuesIssues(fund, { ...input, period }, loan));
  }
  if (issues.length > 0) return { ok: false, issues };

  const purpose = findPurpose(fund, input.purposeId)!;
  const member = findMember(fund, input.memberId)!;
  const amount = roundMoney(input.amount);
  const entry: GroupFundAccountEntry = stripUndefined({
    id: groupFundEntryId(ctx.eventId),
    accountId: input.accountId,
    amount,
    direction: "credit" as const,
    date: input.date,
    note: entryNote(fund, purpose, member.name),
    source: "group_fund_contribution" as const,
    linkedGroupFundId: fund.id,
    linkedGroupFundEventId: ctx.eventId,
  });
  const event = newEvent(ctx, fund.id, {
    kind: "contribution",
    amount,
    purposeId: purpose.id,
    memberId: member.id,
    date: input.date,
    period: input.period ?? input.date.slice(0, 7),
    accountId: input.accountId,
    accountEntryIds: [entry.id],
    note: optionalText(input.note),
    loanId: input.loanId,
  });
  return { ok: true, plan: moneyPlan(ctx, fund, [event], [entry]) };
}

export type PayoutInput = {
  purposeId: string;
  amount: number;
  date: string;
  accountId: string;
  recipient?: string;
  reference?: string;
  note?: string;
};

function payoutIssues(fund: GroupFund, input: PayoutInput): GroupFundIssue[] {
  const issues = checkMoneyInput(fund, input, { allowArchivedPurpose: true });
  if (!isSafeKey(input.accountId)) issues.push("account_required");
  issues.push(
    ...validateOptionalText(input.recipient, GROUP_FUND_LIMITS.recipientMax, "recipient_too_long"),
    ...validateOptionalText(input.reference, GROUP_FUND_LIMITS.referenceMax, "reference_too_long")
  );
  if (issues.length === 0 && roundMoney(input.amount) > purposeHeld(fund, input.purposeId) + 0.005) {
    issues.push("exceeds_held");
  }
  return issues;
}

export function buildPayout(ctx: GroupFundWriteContext, fund: GroupFund, input: PayoutInput): GroupFundWriteResult {
  const issues = payoutIssues(fund, input);
  // Group Loan Phase 2: a loan's purpose pays out only as a bank repayment
  // with its principal / interest split (buildLoanRepayment).
  // Phase 2.1: proceeds are handed out and savings paid back with plain payouts.
  if (issues.length === 0 && purposeLoanRole(findPurpose(fund, input.purposeId)) === "repayment") {
    issues.push("loan_repayment_required");
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, plan: payoutPlan(ctx, fund, input) };
}

/** The payout event, its debit entry and the money plan (validated by the caller). */
function payoutPlan(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: PayoutInput,
  loanFields?: Pick<GroupFundEvent, "loanId" | "principalPart" | "interestPart" | "period">
): GroupFundWritePlan {
  const { event, entry } = payoutParts(ctx, fund, input, loanFields);
  return moneyPlan(ctx, fund, [event], [entry]);
}

/**
 * The payout event and its debit entry. `fund` is the fund as it stands just
 * before the payout (it decides `heldDraw`), which for a Phase 2.1 advance or
 * correction already includes the earlier event of the same plan.
 */
function payoutParts(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: PayoutInput,
  loanFields?: Pick<
    GroupFundEvent,
    | "loanId"
    | "principalPart"
    | "interestPart"
    | "period"
    | "correctionOf"
    | "correctedPrincipalPart"
    | "correctedInterestPart"
    | "advanceAmount"
  >
): { event: GroupFundEvent; entry: GroupFundAccountEntry } {
  const purpose = findPurpose(fund, input.purposeId)!;
  const amount = roundMoney(input.amount);
  const recipient = optionalText(input.recipient);
  const entry: GroupFundAccountEntry = stripUndefined({
    id: groupFundEntryId(ctx.eventId),
    accountId: input.accountId,
    amount,
    direction: "debit" as const,
    date: input.date,
    note: recipient ? `Paid to ${recipient} — ${fund.name} · ${purpose.name}` : entryNote(fund, purpose),
    source: "group_fund_payout" as const,
    linkedGroupFundId: fund.id,
    linkedGroupFundEventId: ctx.eventId,
  });
  const event = newEvent(ctx, fund.id, {
    kind: "payout",
    amount,
    purposeId: purpose.id,
    date: input.date,
    accountId: input.accountId,
    heldDraw: heldDrawFor(fund, input.accountId, amount),
    accountEntryIds: [entry.id],
    recipient,
    reference: optionalText(input.reference),
    note: optionalText(input.note),
    ...loanFields,
  });
  return { event, entry };
}

export type OpeningInput = {
  purposeId: string;
  amount: number;
  date: string;
  /** Where the money sits today. Attribution only — no account is credited. */
  accountId?: string;
  note?: string;
};

/**
 * Money already held before tracking started. It is already inside the
 * account's balance, so no account entry is written; it only enters the fund's
 * totals (and therefore the net worth "held for others" amount).
 */
export function buildOpening(ctx: GroupFundWriteContext, fund: GroupFund, input: OpeningInput): GroupFundWriteResult {
  const issues = checkMoneyInput(fund, input);
  if (input.accountId !== undefined && !isSafeKey(input.accountId)) issues.push("account_required");
  // Phase 2.1: loan proceeds hold only the bank's recorded disbursement.
  if (issues.length === 0 && purposeLoanRole(findPurpose(fund, input.purposeId)) === "proceeds") {
    issues.push("loan_proceeds_bank_only");
  }
  if (issues.length > 0) return { ok: false, issues };
  const event = newEvent(ctx, fund.id, {
    kind: "opening",
    amount: roundMoney(input.amount),
    purposeId: input.purposeId,
    date: input.date,
    accountId: input.accountId,
    note: optionalText(input.note),
  });
  return { ok: true, plan: moneyPlan(ctx, fund, [event], []) };
}

export type PurposeTransferInput = {
  fromPurposeId: string;
  toPurposeId: string;
  amount: number;
  date: string;
  note?: string;
  /**
   * Group Loan Phase 2.1: required (with a `note` giving the reason) when
   * either purpose belongs to a loan. Ordinary transfers ignore it.
   */
  authorised?: boolean;
};

/**
 * Moves held money between two purposes of one fund. The fund's held total is unchanged.
 *
 * Group Loan Phase 2.1: a move touching a loan's purpose (proceeds,
 * repayment or savings) needs explicit authorisation and a reason, which the
 * transfer events keep as their note. Nothing can be moved into proceeds:
 * they hold only the bank's disbursement. Ordinary transfers are unchanged.
 */
export function buildPurposeTransfer(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: PurposeTransferInput
): GroupFundWriteResult {
  const issues = checkMoneyInput(fund, { ...input, purposeId: input.fromPurposeId }, { allowArchivedPurpose: true });
  const to = findPurpose(fund, input.toPurposeId);
  if (!to) issues.push("purpose_unknown");
  else if (to.archived) issues.push("purpose_archived");
  if (input.fromPurposeId === input.toPurposeId) issues.push("purposes_same");
  if (issues.length === 0 && roundMoney(input.amount) > purposeHeld(fund, input.fromPurposeId) + 0.005) {
    issues.push("exceeds_held");
  }
  const fromPurpose = findPurpose(fund, input.fromPurposeId);
  const fromRole = purposeLoanRole(fromPurpose);
  const toRole = purposeLoanRole(to);
  if (issues.length === 0 && (fromRole || toRole)) {
    if (toRole === "proceeds") issues.push("loan_transfer_not_allowed");
    else if (input.authorised !== true || !cleanGroupFundText(input.note)) issues.push("transfer_reason_required");
  }
  if (issues.length > 0) return { ok: false, issues };
  const amount = roundMoney(input.amount);
  const note = optionalText(input.note);
  // Phase 3A: tag the loan when either side is one of its purposes, so
  // firestore.rules can require the reason (`note`) that `transfer_reason_required`
  // already asks for here, instead of trusting this input-only flag alone.
  const loanId = fromRole ? fromPurpose!.loanId : toRole ? to!.loanId : undefined;
  const out = newEvent(ctx, fund.id, {
    kind: "transfer_out",
    amount,
    purposeId: input.fromPurposeId,
    date: input.date,
    transferPairId: ctx.eventId,
    note,
    loanId,
  });
  const inn = newEvent(ctx, fund.id, {
    id: groupFundTransferInId(ctx.eventId),
    kind: "transfer_in",
    amount,
    purposeId: input.toPurposeId,
    date: input.date,
    transferPairId: ctx.eventId,
    note,
    loanId,
  });
  return { ok: true, plan: moneyPlan(ctx, fund, [out, inn], []) };
}

export type AccountMoveInput = {
  purposeId: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  note?: string;
};

/**
 * Held money moved between two of the user's own accounts (e.g. cash
 * deposited into the bank). Debits one, credits the other, both rows sharing
 * a `transferId`, so account screens show a transfer. The fund's held total
 * is unchanged; only `heldByAccount` moves.
 */
export function buildAccountMove(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: AccountMoveInput
): GroupFundWriteResult {
  const issues = checkMoneyInput(fund, input, { allowArchivedPurpose: true });
  if (!isSafeKey(input.fromAccountId) || !isSafeKey(input.toAccountId)) issues.push("account_required");
  else if (input.fromAccountId === input.toAccountId) issues.push("accounts_same");
  if (issues.length === 0 && roundMoney(input.amount) > accountHeld(fund, input.fromAccountId) + 0.005) {
    issues.push("exceeds_account_held");
  }
  if (issues.length > 0) return { ok: false, issues };
  const purpose = findPurpose(fund, input.purposeId)!;
  const amount = roundMoney(input.amount);
  const base = {
    amount,
    date: input.date,
    note: entryNote(fund, purpose),
    source: "group_fund_move" as const,
    linkedGroupFundId: fund.id,
    linkedGroupFundEventId: ctx.eventId,
    transferId: ctx.eventId,
  };
  const out: GroupFundAccountEntry = {
    ...base,
    id: groupFundEntryId(ctx.eventId, "_out"),
    accountId: input.fromAccountId,
    direction: "debit",
  };
  const inn: GroupFundAccountEntry = {
    ...base,
    id: groupFundEntryId(ctx.eventId, "_in"),
    accountId: input.toAccountId,
    direction: "credit",
  };
  const event = newEvent(ctx, fund.id, {
    kind: "account_move",
    amount,
    purposeId: purpose.id,
    date: input.date,
    accountId: input.fromAccountId,
    toAccountId: input.toAccountId,
    accountEntryIds: [out.id, inn.id],
    note: optionalText(input.note),
  });
  return { ok: true, plan: moneyPlan(ctx, fund, [event], [out, inn]) };
}

// ---------------------------------------------------------------------------
// SPENDLY-700: manual backfill of past months (no cron)
// ---------------------------------------------------------------------------

/**
 * The fixed id of a member's backfilled payment for one purpose and month.
 * Events are create-only, so the same month can't be backfilled twice for
 * them, from any device or a double tap.
 *
 * Parts are joined with "~", which no fund, purpose or member id can contain
 * (`isSafeKey`: letters, digits, "_" and "-"), so two different members'
 * months can never produce the same id. (Nothing used the earlier "_" form:
 * it never shipped.)
 */
export const groupFundBackfillId = (fundId: string, period: string, purposeId: string, memberId: string) =>
  `bf~${fundId}~${period}~${purposeId}~${memberId}`;

export type BackfillContributionInput = {
  purposeId: string;
  memberId: string;
  /** The month it counts for (YYYY-MM). */
  period: string;
  amount: number;
  /**
   * `true` (the default for past months): the money is already in the
   * account balance, so no account entry is written and no balance changes.
   * `false`: it hasn't reached the account yet; `accountId` is credited once.
   */
  alreadyInBalance: boolean;
  /** Where the money sits (attribution) or, when not yet in the balance, the account credited. */
  accountId?: string;
  /** Date the money arrived when it moves an account now; defaults to the month's first day. */
  date?: string;
  note?: string;
};

/**
 * A past month's contribution. Archived members and purposes are allowed:
 * the member may have left since. Uses the fixed backfill id, not
 * `ctx.eventId`.
 */
export function buildBackfillContribution(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: BackfillContributionInput
): GroupFundWriteResult {
  const issues: GroupFundIssue[] = [];
  if (groupFundStatus(fund) === "archived") issues.push("fund_archived");
  if (!findPurpose(fund, input.purposeId)) issues.push("purpose_unknown");
  if (!input.memberId) issues.push("member_required");
  else if (!findMember(fund, input.memberId)) issues.push("member_unknown");
  issues.push(...validateGroupFundAmount(input.amount), ...validatePeriod(input.period));
  if (!input.period) issues.push("period_invalid");
  const date = input.date ?? `${input.period}-01`;
  issues.push(...validateDate(date));
  issues.push(...validateOptionalText(input.note, GROUP_FUND_LIMITS.noteMax, "note_too_long"));
  if (!input.alreadyInBalance && !isSafeKey(input.accountId)) issues.push("account_required");
  if (input.alreadyInBalance && input.accountId !== undefined && !isSafeKey(input.accountId)) issues.push("account_required");
  // Group Loan Phase 2: past loan dues aren't backfilled yet (they'd skip the allocation check).
  const backfillRole = purposeLoanRole(findPurpose(fund, input.purposeId));
  if (issues.length === 0 && backfillRole === "repayment") issues.push("loan_required");
  if (issues.length === 0 && backfillRole === "proceeds") issues.push("loan_proceeds_bank_only");
  if (issues.length > 0) return { ok: false, issues };

  const purpose = findPurpose(fund, input.purposeId)!;
  const member = findMember(fund, input.memberId)!;
  const amount = roundMoney(input.amount);
  const eventId = groupFundBackfillId(fund.id, input.period, purpose.id, member.id);
  const entries: GroupFundAccountEntry[] = input.alreadyInBalance
    ? []
    : [
        stripUndefined({
          id: groupFundEntryId(eventId),
          accountId: input.accountId!,
          amount,
          direction: "credit" as const,
          date,
          note: entryNote(fund, purpose, member.name),
          source: "group_fund_contribution" as const,
          linkedGroupFundId: fund.id,
          linkedGroupFundEventId: eventId,
        }),
      ];
  const event = newEvent({ ...ctx, eventId }, fund.id, {
    kind: "contribution",
    amount,
    purposeId: purpose.id,
    memberId: member.id,
    date,
    period: input.period,
    accountId: input.accountId,
    accountEntryIds: entries.length > 0 ? entries.map((e) => e.id) : undefined,
    attributionOnly: input.alreadyInBalance ? true : undefined,
    note: optionalText(input.note),
  });
  return { ok: true, plan: moneyPlan({ ...ctx, eventId }, fund, [event], entries) };
}

export type PastPayoutInput = {
  purposeId: string;
  amount: number;
  date: string;
  /** Where it was paid from: attribution only, nothing is debited again. */
  accountId?: string;
  recipient?: string;
  reference?: string;
  note?: string;
};

/**
 * A payout made before it was tracked here: the money already left the
 * account, so no account entry is written. It lowers the fund's held total
 * (and, when `accountId` is set, what the fund holds in that account).
 */
export function buildPastPayout(ctx: GroupFundWriteContext, fund: GroupFund, input: PastPayoutInput): GroupFundWriteResult {
  const issues = checkMoneyInput(fund, input, { allowArchivedPurpose: true });
  if (input.accountId !== undefined && !isSafeKey(input.accountId)) issues.push("account_required");
  issues.push(
    ...validateOptionalText(input.recipient, GROUP_FUND_LIMITS.recipientMax, "recipient_too_long"),
    ...validateOptionalText(input.reference, GROUP_FUND_LIMITS.referenceMax, "reference_too_long")
  );
  if (issues.length === 0 && roundMoney(input.amount) > purposeHeld(fund, input.purposeId) + 0.005) {
    issues.push("exceeds_held");
  }
  if (issues.length === 0 && purposeLoanRole(findPurpose(fund, input.purposeId)) === "repayment") {
    issues.push("loan_repayment_required");
  }
  if (issues.length > 0) return { ok: false, issues };
  const amount = roundMoney(input.amount);
  const event = newEvent(ctx, fund.id, {
    kind: "payout",
    amount,
    purposeId: input.purposeId,
    date: input.date,
    accountId: input.accountId,
    heldDraw: input.accountId ? heldDrawFor(fund, input.accountId, amount) : undefined,
    attributionOnly: true,
    recipient: optionalText(input.recipient),
    reference: optionalText(input.reference),
    note: optionalText(input.note),
  });
  return { ok: true, plan: moneyPlan(ctx, fund, [event], []) };
}

// ---------------------------------------------------------------------------
// Reversal
// ---------------------------------------------------------------------------

export type ReversalInput = {
  /** The event to undo. For a purpose transfer, either half undoes both. */
  target: GroupFundEvent;
  /** Every event of this fund this device knows, to find the transfer pair and earlier reversals. */
  knownEvents: readonly GroupFundEvent[];
  /** Local date of the correction; the account legs are dated with it. */
  date: string;
  note?: string;
  /**
   * Group Loan Phase 2: the target's loan, loaded from Firestore. Required
   * to undo a loan repayment (its totals move back); not needed otherwise.
   */
  loan?: GroupLoan | null;
};

function reversalOf(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  target: GroupFundEvent,
  date: string,
  note: string | undefined
): { event: GroupFundEvent; entries: GroupFundAccountEntry[] } {
  const kind = target.kind as Exclude<GroupFundEventKind, "reversal">;
  const id = groupFundReversalId(target.id);
  const entries: GroupFundAccountEntry[] = [];
  for (const originalId of target.accountEntryIds ?? []) {
    const isMoveIn = kind === "account_move" && originalId.endsWith("_in");
    const accountId = isMoveIn ? target.toAccountId : target.accountId;
    if (!accountId) continue;
    // The original credited (contribution, move-in) or debited (payout, move-out); undo it.
    const originalCredit = kind === "contribution" || kind === "loan_disbursement" || isMoveIn;
    entries.push(
      stripUndefined({
        id: groupFundReversalEntryId(originalId),
        accountId,
        amount: target.amount,
        direction: originalCredit ? ("debit" as const) : ("credit" as const),
        date,
        note: `Correction — ${fund.name}`,
        source: "group_fund_reversal" as const,
        linkedGroupFundId: fund.id,
        linkedGroupFundEventId: id,
        reversalOf: originalId,
        transferId: kind === "account_move" ? id : undefined,
      })
    );
  }
  const event = newEvent(ctx, fund.id, {
    id,
    kind: "reversal",
    reversalOf: target.id,
    reversedKind: kind,
    amount: target.amount,
    purposeId: target.purposeId,
    memberId: target.memberId,
    period: target.period,
    date,
    accountId: target.accountId,
    toAccountId: target.toAccountId,
    heldDraw: reversalHeldDraw(target),
    accountEntryIds: entries.length > 0 ? entries.map((e) => e.id) : undefined,
    transferPairId: target.transferPairId,
    note,
    // Group Loan Phase 2: the undo carries the original's loan link and split.
    loanId: target.loanId,
    principalPart: target.principalPart,
    interestPart: target.interestPart,
    // Phase 3A.3: and its organiser advance, so reversing a repayment also
    // reverses the advance it carried — one event, one undo.
    advanceAmount: target.advanceAmount,
  });
  return { event, entries };
}

/**
 * Undoes one event with an explicit, auditable reversal. The original is
 * never changed or deleted. Refused when the undo would leave a purpose (or,
 * for an account move, an account) holding less than nothing — for example
 * reversing a contribution whose money has already been paid out.
 */
export function buildReversal(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: ReversalInput
): GroupFundWriteResult {
  const { target } = input;
  const issues: GroupFundIssue[] = [];
  if (groupFundStatus(fund) === "archived") issues.push("fund_archived");
  if (target.fundId !== fund.id || target.kind === "reversal") issues.push("reversal_not_allowed");
  issues.push(...validateDate(input.date));
  issues.push(...validateOptionalText(input.note, GROUP_FUND_LIMITS.noteMax, "note_too_long"));
  if (issues.length > 0) return { ok: false, issues };

  let targets: GroupFundEvent[] = [target];
  if (target.kind === "transfer_in" || target.kind === "transfer_out") {
    const pair = input.knownEvents.find(
      (e) => e.id !== target.id && e.transferPairId === target.transferPairId && e.kind !== "reversal"
    );
    if (!pair) return fail("reversal_not_allowed");
    targets = target.kind === "transfer_out" ? [target, pair] : [pair, target];
  }
  const reversed = reversedGroupFundEventIds(input.knownEvents);
  if (targets.some((t) => reversed.has(t.id))) return fail("already_reversed");

  // Group Loan: undoing a loan money event moves the loan's totals back by
  // exactly the original. A repayment is undone only on an active loan (a
  // closed loan is corrected with buildLoanRepaymentCorrection, or reopened
  // first); disbursements and advances on any loan of this fund.
  const loanTarget = targets.find((t) => t.loanId && (t.kind === "payout" || isLoanFundingKind(t.kind)));
  let loanWrite: GroupFundLoanWrite | undefined;
  if (loanTarget) {
    const loan = input.loan;
    if (!loan || loan.id !== loanTarget.loanId || loan.fundId !== fund.id) return fail("loan_unknown");
    const undo = loanTarget.kind === "payout" ? repaymentUndo(loan, loanTarget) : fundingUndo(loan, loanTarget);
    if (!undo.ok) return fail(undo.issue);
    loanWrite = undo.write;
  }

  const note = optionalText(input.note);
  const parts = targets.map((t) => reversalOf(ctx, fund, t, input.date, note));
  const events = parts.map((p) => p.event);
  const entries = parts.flatMap((p) => p.entries);
  const plan = moneyPlan(ctx, fund, events, entries);

  // Nothing may go below zero after the undo, as this device sees the fund.
  for (const [path, delta] of Object.entries(plan.increments)) {
    if (delta >= 0) continue;
    const isHeld = path.endsWith(".held") || path.startsWith("heldByAccount.");
    if (!isHeld) continue;
    const current = readPath(fund, path);
    if (roundMoney(current + delta) < -0.005) {
      return fail(path.startsWith("heldByAccount.") ? "exceeds_account_held" : "exceeds_held");
    }
  }
  return { ok: true, plan: loanWrite ? { ...plan, loan: loanWrite } : plan };
}

function readPath(fund: GroupFund, path: string): number {
  let cursor: unknown = fund;
  for (const part of path.split(".")) {
    if (cursor === null || typeof cursor !== "object") return 0;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === "number" ? cursor : 0;
}

// ---------------------------------------------------------------------------
// Group Loan Phase 2 (docs/GROUP_LOAN_PHASE_2.md)
// ---------------------------------------------------------------------------
//
// A loan lives in `groupFundLoans/{loanId}`; its money moves through the
// fund's ordinary events:
//   - member dues    = `contribution` on the loan's purpose, with `loanId`
//   - bank repayment = `payout` on the loan's purpose, with `loanId`,
//                      `principalPart` and `interestPart`
//   - savings        = ordinary contributions to a separate purpose
// Phase 2.1 (docs/GROUP_LOAN_PHASE_2_1.md) added two loan-only kinds, which
// firestore.rules doesn't accept yet (GROUP_FUND_LOAN_EVENT_KINDS):
//   - `loan_disbursement`  the bank's money into the loan's proceeds purpose
//   - `advance_repayment`  the group paying an organiser advance back
// A third, `organiser_advance`, existed only from Phase 2.1 to Phase 3A.2; no
// production data ever used it (no UI/navigation ever called it). Phase 3A.3
// (docs/GROUP_LOAN_PHASE_3A_3.md) folds it into the repayment payout event's
// own `advanceAmount` field instead, so a repayment with an advance is one
// event, not a two-event companion write.
// Nothing here creates a repayment from the projected schedule, assumes a
// disbursement, or lets member dues or savings reduce the principal.

/** Loan ids sit inside purpose ids (`<loanId>-loan`), which must stay within 64 characters. */
const LOAN_ID_MAX = 56;

export const groupLoanPurposeId = (loanId: string) => `${loanId}-loan`;
export const groupLoanSavingsPurposeId = (loanId: string) => `${loanId}-sav`;
export const groupLoanProceedsPurposeId = (loanId: string) => `${loanId}-prc`;

function isLoanFundingKind(kind: string): kind is "loan_disbursement" | "advance_repayment" {
  return kind === "loan_disbursement" || kind === "advance_repayment";
}

/**
 * The fund as it stands after `events` (held per purpose, in total and per
 * account) — used to validate the next event of the same plan. Totals buckets
 * are not needed for that and are left as they were.
 */
function fundAfterEvents(fund: GroupFund, events: readonly GroupFundEvent[]): GroupFund {
  const byPurpose: Record<string, GroupFund["totals"]> = { ...fund.byPurpose };
  const heldByAccount: Record<string, number> = { ...fund.heldByAccount };
  let held = fund.totals.held;
  for (const event of events) {
    const effect = groupFundEventEffect(event);
    const current = byPurpose[event.purposeId] ?? emptyGroupFundTotals();
    byPurpose[event.purposeId] = { ...current, held: roundMoney(current.held + effect.heldDelta) };
    held = roundMoney(held + effect.heldDelta);
    for (const [accountId, delta] of Object.entries(effect.accountDeltas)) {
      heldByAccount[accountId] = roundMoney((heldByAccount[accountId] ?? 0) + delta);
    }
  }
  return { ...fund, byPurpose, heldByAccount, totals: { ...fund.totals, held } };
}

const paise = (v: number) => Math.round(roundMoney(v) * 100);

type LoanUndo = { ok: true; write: GroupFundLoanWrite } | { ok: false; issue: GroupFundIssue };

/**
 * Undoing a bank repayment: only on an active loan; the exact split goes
 * back. Phase 3A.3: when the repayment carried an organiser advance
 * (`advanceAmount`), the same reversal also moves `totals.advanced` back —
 * one event, one undo, so the two totals can never drift apart the way two
 * separately-reversed events could.
 */
function repaymentUndo(loan: GroupLoan, target: GroupFundEvent): LoanUndo {
  if (loan.status !== "active") return { ok: false, issue: "loan_closed" };
  const principal = target.principalPart;
  const interest = target.interestPart;
  const advance = target.advanceAmount ?? 0;
  if (
    validateGroupLoanRepayment(
      { amount: target.amount, principalPart: principal ?? NaN, interestPart: interest ?? NaN },
      Number.MAX_SAFE_INTEGER
    ).length > 0 ||
    roundMoney(loan.totals.principalRepaid - principal!) < -0.005 ||
    roundMoney(loan.totals.interestPaid - interest!) < -0.005
  ) {
    return { ok: false, issue: "reversal_not_allowed" };
  }
  // An advance the group has already paid (part of) back can't be undone first.
  if (advance > 0 && paise(loan.totals.advanced ?? 0) - paise(advance) < paise(loan.totals.advanceRepaid ?? 0)) {
    return { ok: false, issue: "advance_already_repaid" };
  }
  return { ok: true, write: loanTotalsWrite(loan.id, groupFundReversalId(target.id), -principal!, -interest!, -advance) };
}

/** Undoing a disbursement or an advance repayment (any loan status): the exact amount comes off its total. */
function fundingUndo(loan: GroupLoan, target: GroupFundEvent): LoanUndo {
  const t = loan.totals;
  const amount = roundMoney(target.amount);
  let key: "disbursedPrincipal" | "advanceRepaid";
  if (target.kind === "loan_disbursement") {
    key = "disbursedPrincipal";
    if (paise(t.disbursedPrincipal ?? 0) < paise(amount)) return { ok: false, issue: "reversal_not_allowed" };
  } else {
    key = "advanceRepaid";
    if (paise(t.advanceRepaid ?? 0) < paise(amount)) return { ok: false, issue: "reversal_not_allowed" };
  }
  return {
    ok: true,
    write: {
      loanId: loan.id,
      mode: "update",
      fields: { lastEventId: groupFundReversalId(target.id) },
      increments: { [`totals.${key}`]: -amount },
      version: { kind: "increment" },
    },
  };
}

/** The local month (YYYY-MM) of `nowMs`, matching `fundStartPeriod`. */
function localPeriod(nowMs: number): string {
  const d = new Date(nowMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Loan totals moved by one repayment (or, negated, its undo). */
function loanTotalsWrite(loanId: string, eventId: string, principal: number, interest: number, advance = 0): GroupFundLoanWrite {
  const increments: Record<string, number> = {};
  if (principal !== 0) {
    increments["totals.principalRepaid"] = roundMoney(principal);
    increments["totals.outstanding"] = roundMoney(-principal);
  }
  if (interest !== 0) increments["totals.interestPaid"] = roundMoney(interest);
  if (advance !== 0) increments["totals.advanced"] = roundMoney(advance);
  return { loanId, mode: "update", fields: { lastEventId: eventId }, increments, version: { kind: "increment" } };
}

/** Each member exists, isn't archived and is part of the fund in `period`. */
function loanMemberIssues(fund: GroupFund, memberIds: readonly string[], period: string): GroupFundIssue[] {
  for (const id of memberIds) {
    const member = findMember(fund, id);
    if (!member) return ["member_unknown"];
    if (member.archived) return ["member_archived"];
    if (!memberOwesIn(member, period)) return ["member_not_owing"];
  }
  return [];
}

/** The loan is this fund's active loan. */
function activeLoanIssues(fund: GroupFund, loan: GroupLoan | null | undefined): GroupFundIssue[] {
  if (!loan || loan.fundId !== fund.id) return ["loan_unknown"];
  if (loan.status !== "active") return ["loan_closed"];
  if (fund.activeLoanId !== loan.id) return ["loan_unknown"];
  return [];
}

export type CreateGroupLoanInput = {
  /** Minted once per submit (like a fund id); reused on retry. */
  loanId: string;
  /** The loan's name; also its repayment purpose's name. */
  name: string;
  mode: GroupLoanMode;
  /** Sanctioned principal per member (`per_member`) or for the group (`total`). */
  principalPerMember?: number;
  groupPrincipal?: number;
  /**
   * Phase 2.2: the principal the schedule and outstanding run on, chosen
   * explicitly (0 < value ≤ sanctioned). Required: never assumed equal to the
   * sanctioned amount or to a later disbursement.
   */
  interestBearingPrincipal: number;
  annualRatePct: number;
  tenureMonths: number;
  /** YYYY-MM of the first installment, chosen explicitly. */
  firstPeriod: string;
  /** The members sharing the loan from the first installment (the participant count). */
  memberIds: string[];
  /** Optional thrift per member per month, collected in its own purpose. */
  savingsPerMember?: number;
  /** Name of the savings purpose; defaults to "<name> savings". */
  savingsName?: string;
  note?: string;
};

/**
 * Sets up a loan: validates the terms, freezes the projected schedule, writes
 * the first (approved) allocation, adds the loan's repayment purpose (and an
 * optional savings purpose) to the fund and points `activeLoanId` at it.
 *
 * The fund is written like a config edit (literal next `version`), so a second
 * device starting a loan at the same time is rejected. The loan document is
 * created with zero totals: no money moves, and the loan is not assumed to
 * have been disbursed.
 */
export function buildCreateGroupLoan(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  input: CreateGroupLoanInput
): GroupFundWriteResult {
  if (groupFundStatus(fund) === "archived") return fail("fund_archived");
  if (fund.activeLoanId) return fail("loan_active_exists");
  if (!isSafeKey(input.loanId) || input.loanId.length > LOAN_ID_MAX) return fail("id_invalid");
  const issues: GroupFundIssue[] = [];
  const purposeId = groupLoanPurposeId(input.loanId);
  const savingsPurposeId = groupLoanSavingsPurposeId(input.loanId);
  if (fund.purposes.some((p) => p.loanId === input.loanId || p.id === purposeId || p.id === savingsPurposeId)) {
    issues.push("loan_exists");
  }
  const nameIssues = validateFundName(input.name);
  issues.push(...nameIssues);
  issues.push(...validateOptionalText(input.note, GROUP_FUND_LIMITS.noteMax, "note_too_long"));
  if (input.savingsPerMember !== undefined && validateGroupFundAmount(input.savingsPerMember).length > 0) {
    issues.push("savings_invalid");
  }
  const memberIds = Array.isArray(input.memberIds) ? input.memberIds : [];
  const projected = projectGroupLoan({
    mode: input.mode,
    principalPerMember: input.principalPerMember,
    groupPrincipal: input.groupPrincipal,
    interestBearingPrincipal: input.interestBearingPrincipal,
    participantCount: memberIds.length,
    annualRatePct: input.annualRatePct,
    tenureMonths: input.tenureMonths,
    firstPeriod: input.firstPeriod,
  });
  if (!projected.ok) issues.push(...projected.issues);
  const initial = initialGroupLoanAllocation(
    { participantCount: memberIds.length, firstPeriod: input.firstPeriod },
    {
      effectivePeriod: input.firstPeriod,
      memberIds,
      savingsPerMember: input.savingsPerMember,
      approvedAtMs: ctx.nowMs,
      approvedBy: ctx.uid,
      note: optionalText(input.note),
    }
  );
  if (!initial.ok) issues.push(...initial.issues);
  if (initial.ok && projected.ok) issues.push(...loanMemberIssues(fund, memberIds, input.firstPeriod));

  const name = cleanGroupFundText(input.name);
  const defaultSavingsName = `${name} savings`;
  const savingsName =
    cleanGroupFundText(input.savingsName) ||
    (defaultSavingsName.length <= GROUP_FUND_LIMITS.nameMax ? defaultSavingsName : "Loan savings");
  const proceedsPurposeId = groupLoanProceedsPurposeId(input.loanId);
  // Phase 2.1: the bank's money, the members' repayments and the savings are
  // three separate purposes, so none can silently pay for another.
  const added: GroupFundPurpose[] = [
    { id: proceedsPurposeId, name: `${name.slice(0, GROUP_FUND_LIMITS.nameMax - 9).trim()} proceeds`, cadence: "adhoc", loanId: input.loanId, loanRole: "proceeds" },
    { id: purposeId, name, cadence: "monthly", loanId: input.loanId, loanRole: "repayment" },
  ];
  if (input.savingsPerMember !== undefined) {
    added.push({ id: savingsPurposeId, name: savingsName, cadence: "monthly", loanId: input.loanId, loanRole: "savings" });
  }
  const purposes = [...fund.purposes, ...added];
  if (!issues.includes("loan_exists") && nameIssues.length === 0) issues.push(...validatePurposes(purposes));
  if (issues.length > 0 || !projected.ok || !initial.ok) return { ok: false, issues: [...new Set(issues)] };

  const { sanctionedPrincipal, interestBearingPrincipal, projection } = projected;
  const loanFields = stripUndefined({
    fundId: fund.id,
    name,
    schemaVersion: GROUP_LOAN_SCHEMA_VERSION,
    purposeId,
    savingsPurposeId: input.savingsPerMember !== undefined ? savingsPurposeId : undefined,
    proceedsPurposeId,
    status: "active" as const,
    mode: input.mode,
    principalPerMember: input.mode === "per_member" ? roundMoney(input.principalPerMember!) : undefined,
    sanctionedPrincipal,
    interestBearingPrincipal,
    annualRatePct: input.annualRatePct,
    tenureMonths: input.tenureMonths,
    firstPeriod: input.firstPeriod,
    method: GROUP_LOAN_METHODS[0],
    calcVersion: projection.calcVersion,
    installment: projection.installment,
    schedule: projection.rows,
    allocations: [stripUndefined(initial.allocation)],
    totals: emptyGroupLoanTotals(interestBearingPrincipal),
    version: 1,
    createdAtMs: ctx.nowMs,
  });
  return {
    ok: true,
    plan: {
      fundId: fund.id,
      mode: "update",
      fields: { purposes: cleanPurposes(purposes), activeLoanId: input.loanId },
      increments: {},
      version: { kind: "expect", next: (fund.version ?? 0) + 1 },
      events: [],
      accountEntries: [],
      balanceLegs: [],
      loan: { loanId: input.loanId, mode: "create", fields: loanFields, increments: {}, version: { kind: "expect", next: 1 } },
      nowMs: ctx.nowMs,
    },
  };
}

export type LoanRepaymentInput = {
  /** The amount the bank actually took. */
  amount: number;
  /** The bank's principal and interest for this payment; must add up to `amount`. */
  principalPart: number;
  interestPart: number;
  date: string;
  /** The cash or bank account it was paid from. */
  accountId: string;
  /** Optional installment month it counts toward (YYYY-MM). Defaults to the date's month when read. */
  period?: string;
  /** The lender, e.g. the bank's name. */
  recipient?: string;
  reference?: string;
  note?: string;
  /**
   * Phase 3A.3: how much of `amount` the organiser paid from their own money
   * because the members' dues didn't cover it. Stored as `advanceAmount` on
   * this same repayment event — not a separate `organiser_advance` event
   * (Phase 2.1–3A.2) — so the batch is one event, not a two-event companion
   * write. No account leg either way: the bank debit above is the only
   * balance change, and the advance is owed back to the organiser.
   */
  advance?: number;
};

/**
 * The fund as it would read immediately after the organiser's advance had
 * credited `accountId` (held money only — no event, no account leg). Used
 * only to compute the repayment's own draw (`heldDraw`) and validate it
 * against dues-plus-advance, exactly as the old, separate `organiser_advance`
 * event's effect used to before Phase 3A.3 folded it into the repayment.
 */
function fundAfterAdvanceCredit(fund: GroupFund, purposeId: string, accountId: string, advanceAmount: number): GroupFund {
  const current = fund.byPurpose[purposeId] ?? emptyGroupFundTotals();
  return {
    ...fund,
    byPurpose: { ...fund.byPurpose, [purposeId]: { ...current, held: roundMoney(current.held + advanceAmount) } },
    heldByAccount: { ...fund.heldByAccount, [accountId]: roundMoney((fund.heldByAccount[accountId] ?? 0) + advanceAmount) },
    totals: { ...fund.totals, held: roundMoney(fund.totals.held + advanceAmount) },
  };
}

/**
 * Records one actual bank repayment: an ordinary payout from the loan's
 * purpose (debiting the paying account exactly as a payout does) that also
 * carries the caller's principal / interest split, plus the matching loan
 * total increments in the same plan. Partial, interest-only, off-schedule and
 * several-per-month repayments are all allowed; nothing is inferred from the
 * projected schedule. Like any payout it can't take more than the loan's
 * purpose holds.
 */
export function buildLoanRepayment(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  loan: GroupLoan | null | undefined,
  input: LoanRepaymentInput
): GroupFundWriteResult {
  const loanIssues = activeLoanIssues(fund, loan);
  if (loanIssues.length > 0) return { ok: false, issues: loanIssues };
  const active = loan!;
  const issues: GroupFundIssue[] = [
    ...validateGroupLoanRepayment(
      { amount: input.amount, principalPart: input.principalPart, interestPart: input.interestPart },
      active.totals.outstanding
    ),
    ...validatePeriod(input.period),
  ];
  const payout: PayoutInput = {
    purposeId: active.purposeId,
    amount: input.amount,
    date: input.date,
    accountId: input.accountId,
    recipient: input.recipient,
    reference: input.reference,
    note: input.note,
  };
  if (
    input.advance !== undefined &&
    (validateGroupFundAmount(input.advance).length > 0 || roundMoney(input.advance) > roundMoney(input.amount) + 0.005)
  ) {
    issues.push("advance_invalid");
  }
  const advanceAmount = input.advance !== undefined && issues.length === 0 ? roundMoney(input.advance) : undefined;
  // The advance is credited first (virtually), so the payout is checked and
  // drawn against dues + advance, same as before Phase 3A.3.
  const view = advanceAmount ? fundAfterAdvanceCredit(fund, active.purposeId, input.accountId, advanceAmount) : fund;
  if (issues.length === 0) issues.push(...payoutIssues(view, payout));
  if (issues.length > 0) return { ok: false, issues: [...new Set(issues)] };

  const principalPart = roundMoney(input.principalPart);
  const interestPart = roundMoney(input.interestPart);
  const { event, entry } = payoutParts(ctx, view, payout, {
    loanId: active.id,
    principalPart,
    interestPart,
    period: input.period,
    advanceAmount,
  });
  const plan = moneyPlan(ctx, fund, [event], [entry]);
  const loanWrite = loanTotalsWrite(active.id, ctx.eventId, principalPart, interestPart, advanceAmount ?? 0);
  return { ok: true, plan: { ...plan, loan: loanWrite } };
}

export type LoanDisbursementInput = {
  /** What the bank actually paid out (may be less than the sanctioned principal). */
  amount: number;
  date: string;
  reference?: string;
  note?: string;
};

/**
 * Phase 2.1/3A.2: records the bank's actual disbursement, once per loan (R1).
 * This is a Group Loan tracking fact only — it raises the fund's held money
 * in the loan's proceeds purpose (`totals.held`/`totals.loanDisbursed`) and
 * the loan's own `totals.disbursedPrincipal`, by the same amount, so net
 * worth is unchanged (the held rise is already a personal liability,
 * `netWorth.ts`). It is never a member contribution, and creating a loan
 * records nothing on its own.
 *
 * Phase 3A.2 correction: a disbursement is NOT proof the money reached one of
 * the organiser's own tracked accounts — the bank may pay a dedicated loan
 * account, a joint account, or cash never otherwise tracked in Spendly. So it
 * writes no `accountEntries` row, no account balance leg, and is never
 * classified as personal income: no `accountId` is accepted or stored, and
 * `heldByAccount` isn't credited either (the same "held money with no
 * specific account" the fund already supports for an opening balance
 * recorded with no account, SPENDLY-688). A reconciliation screen that reads
 * `totals.held − Σ heldByAccount` as "unattributed" already renders this
 * correctly; no account is ever falsely shown as holding it.
 *
 * The loan document is written with a literal next `version`, so a second
 * device recording the disbursement at the same time is rejected; once one is
 * recorded, another is refused until it is undone.
 */
export function buildLoanDisbursement(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  loan: GroupLoan | null | undefined,
  input: LoanDisbursementInput
): GroupFundWriteResult {
  const loanIssues = activeLoanIssues(fund, loan);
  if (loanIssues.length > 0) return { ok: false, issues: loanIssues };
  const active = loan!;
  const proceeds = active.proceedsPurposeId ? findPurpose(fund, active.proceedsPurposeId) : undefined;
  if (!proceeds || purposeLoanRole(proceeds) !== "proceeds") return fail("purpose_unknown");
  if (paise(active.totals.disbursedPrincipal ?? 0) > 0) return fail("loan_already_disbursed");
  const issues = checkMoneyInput(fund, { ...input, purposeId: proceeds.id });
  issues.push(...validateOptionalText(input.reference, GROUP_FUND_LIMITS.referenceMax, "reference_too_long"));
  // Phase 2.2: bounded by the sanctioned principal. Recording it never changes
  // the interest-bearing principal, the schedule or the outstanding amount.
  if (issues.length === 0 && paise(input.amount) > paise(active.sanctionedPrincipal)) issues.push("exceeds_principal");
  if (issues.length > 0) return { ok: false, issues };

  const amount = roundMoney(input.amount);
  const event = newEvent(ctx, fund.id, {
    kind: "loan_disbursement",
    amount,
    purposeId: proceeds.id,
    date: input.date,
    reference: optionalText(input.reference),
    note: optionalText(input.note),
    loanId: active.id,
  });
  const plan = moneyPlan(ctx, fund, [event], []);
  return {
    ok: true,
    plan: {
      ...plan,
      loan: {
        loanId: active.id,
        mode: "update",
        fields: { lastEventId: ctx.eventId },
        increments: { "totals.disbursedPrincipal": amount },
        version: { kind: "expect", next: (active.version ?? 0) + 1 },
      },
    },
  };
}

export type AdvanceReimbursementInput = {
  amount: number;
  date: string;
  /** The account holding the group's money that now becomes the organiser's again. */
  accountId: string;
  note?: string;
};

/**
 * Phase 2.1: the group pays an organiser advance back from money it holds in
 * the loan's repayment purpose (usually later dues). No balance moves — the
 * money is already in the organiser's account; it just stops being held for
 * others. Can't pay back more than is owed, than the purpose holds, or than
 * the fund holds in that account. Allowed after the loan is closed.
 */
export function buildAdvanceReimbursement(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  loan: GroupLoan | null | undefined,
  input: AdvanceReimbursementInput
): GroupFundWriteResult {
  if (!loan || loan.fundId !== fund.id) return fail("loan_unknown");
  const issues = checkMoneyInput(fund, { ...input, purposeId: loan.purposeId }, { allowArchivedPurpose: true });
  if (!isSafeKey(input.accountId)) issues.push("account_required");
  if (issues.length === 0) {
    const owed = paise(loan.totals.advanced ?? 0) - paise(loan.totals.advanceRepaid ?? 0);
    const amount = paise(input.amount);
    if (amount > owed) issues.push("exceeds_advance");
    else if (amount > paise(purposeHeld(fund, loan.purposeId))) issues.push("exceeds_held");
    else if (amount > paise(accountHeld(fund, input.accountId))) issues.push("exceeds_account_held");
  }
  if (issues.length > 0) return { ok: false, issues };
  const amount = roundMoney(input.amount);
  const event = newEvent(ctx, fund.id, {
    kind: "advance_repayment",
    amount,
    purposeId: loan.purposeId,
    date: input.date,
    accountId: input.accountId,
    loanId: loan.id,
    note: optionalText(input.note),
  });
  const plan = moneyPlan(ctx, fund, [event], []);
  return {
    ok: true,
    plan: {
      ...plan,
      loan: {
        loanId: loan.id,
        mode: "update",
        fields: { lastEventId: ctx.eventId },
        increments: { "totals.advanceRepaid": amount },
        version: { kind: "increment" },
      },
    },
  };
}

export type LoanRepaymentCorrectionInput = {
  /** The repayment being corrected. It stays in the history; a reversal undoes it. */
  target: GroupFundEvent;
  /** Every event of this fund this device knows, to refuse a second undo. */
  knownEvents: readonly GroupFundEvent[];
  /** Local date of the correction. */
  date: string;
  /** The repayment as it should have been (no advance). */
  replacement: Omit<LoanRepaymentInput, "advance">;
};

/**
 * Phase 2.1: replaces a recorded bank repayment in one plan — a reversal of
 * the original (exact split back) plus the corrected repayment. Works on an
 * active loan, and on a closed loan when the replacement keeps the same
 * principal, so the loan stays fully repaid and stays closed: the fund's
 * `activeLoanId` (which may already point at a newer loan) is not touched.
 * A correction that changes a closed loan's principal needs an explicit
 * reopen first (`buildReopenGroupLoan`).
 */
export function buildLoanRepaymentCorrection(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  loan: GroupLoan | null | undefined,
  input: LoanRepaymentCorrectionInput
): GroupFundWriteResult {
  const { target } = input;
  if (!loan || loan.fundId !== fund.id || target.loanId !== loan.id || target.fundId !== fund.id) return fail("loan_unknown");
  if (target.kind !== "payout") return fail("reversal_not_allowed");
  if (groupFundStatus(fund) === "archived") return fail("fund_archived");
  if (reversedGroupFundEventIds(input.knownEvents).has(target.id)) return fail("already_reversed");
  const original = { amount: target.amount, principalPart: target.principalPart ?? NaN, interestPart: target.interestPart ?? NaN };
  if (validateGroupLoanRepayment(original, Number.MAX_SAFE_INTEGER).length > 0) return fail("reversal_not_allowed");
  if (loan.status === "active" && fund.activeLoanId !== loan.id) return fail("loan_unknown");
  const r = input.replacement;
  const outstandingBefore = roundMoney(loan.totals.outstanding + original.principalPart);
  const issues: GroupFundIssue[] = [
    ...validateDate(input.date),
    ...validateGroupLoanRepayment({ amount: r.amount, principalPart: r.principalPart, interestPart: r.interestPart }, outstandingBefore),
    ...validatePeriod(r.period),
  ];
  if (issues.length === 0 && loan.status !== "active" && paise(r.principalPart) !== paise(original.principalPart)) {
    issues.push("loan_correction_invalid");
  }
  if (issues.length > 0) return { ok: false, issues };

  const undo = reversalOf(ctx, fund, target, input.date, optionalText(r.note));
  const payout: PayoutInput = {
    purposeId: loan.purposeId,
    amount: r.amount,
    date: r.date,
    accountId: r.accountId,
    recipient: r.recipient,
    reference: r.reference,
    note: r.note,
  };
  const view = fundAfterEvents(fund, [undo.event]);
  const payoutProblems = payoutIssues(view, payout);
  if (payoutProblems.length > 0) return { ok: false, issues: payoutProblems };
  const principalPart = roundMoney(r.principalPart);
  const interestPart = roundMoney(r.interestPart);
  const { event, entry } = payoutParts(ctx, view, payout, {
    loanId: loan.id,
    principalPart,
    interestPart,
    period: r.period,
    correctionOf: target.id,
    correctedPrincipalPart: original.principalPart,
    correctedInterestPart: original.interestPart,
  });
  const plan = moneyPlan(ctx, fund, [undo.event, event], [...undo.entries, entry]);
  // The replacement never carries an advance (LoanRepaymentCorrectionInput
  // excludes it) — if the repayment being corrected had one, this undoes it
  // in full, the same as an ordinary reversal (repaymentUndo) would.
  const write = loanTotalsWrite(
    loan.id,
    ctx.eventId,
    roundMoney(principalPart - original.principalPart),
    roundMoney(interestPart - original.interestPart),
    roundMoney(-(target.advanceAmount ?? 0))
  );
  return { ok: true, plan: { ...plan, loan: write } };
}

/**
 * Phase 2.1: explicitly reopens a closed loan so a correction that changes its
 * principal can be recorded. Only when the fund has no other active loan
 * (never overwrites one) and with explicit approval. The loan's repayment and
 * proceeds purposes are restored; its history is untouched.
 *
 * Phase 2.2: a reason is required (trimmed, non-empty, ≤ 500 characters). It
 * is appended to the loan's `reopenHistory` with who approved it and when,
 * so every reopen stays on record.
 */
export function buildReopenGroupLoan(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  loan: GroupLoan | null | undefined,
  input: { approved: boolean; reason: string }
): GroupFundWriteResult {
  if (!loan || loan.fundId !== fund.id) return fail("loan_unknown");
  if (loan.status !== "closed") return fail("no_change");
  if (groupFundStatus(fund) === "archived") return fail("fund_archived");
  if (fund.activeLoanId) return fail("loan_active_exists");
  if (input.approved !== true) return fail("approval_required");
  const reason = typeof input.reason === "string" ? cleanGroupFundText(input.reason) : "";
  if (!reason) return fail("reason_required");
  if (reason.length > GROUP_LOAN_LIMITS.reopenReasonMax) return fail("note_too_long");
  const restore = new Set([loan.purposeId, loan.proceedsPurposeId].filter(Boolean));
  const purposes = fund.purposes.map((p) => (restore.has(p.id) ? { ...p, archived: undefined } : p));
  return {
    ok: true,
    plan: {
      fundId: fund.id,
      mode: "update",
      fields: { purposes: cleanPurposes(purposes), activeLoanId: loan.id },
      increments: {},
      version: { kind: "expect", next: (fund.version ?? 0) + 1 },
      events: [],
      accountEntries: [],
      balanceLegs: [],
      loan: {
        loanId: loan.id,
        mode: "update",
        fields: {
          status: "active",
          reopenedAtMs: ctx.nowMs,
          reopenHistory: [...(loan.reopenHistory ?? []), { atMs: ctx.nowMs, by: ctx.uid, reason }],
        },
        increments: {},
        version: { kind: "expect", next: (loan.version ?? 0) + 1 },
      },
      nowMs: ctx.nowMs,
    },
  };
}

export type LoanAllocationChangeInput = {
  /** First month (YYYY-MM) the new split applies to. */
  effectivePeriod: string;
  memberIds: string[];
  savingsPerMember?: number;
  note?: string;
  /** The admin explicitly approved this change. Required. */
  approved: boolean;
};

/**
 * Appends an approved membership change to the loan's allocations. Earlier
 * allocations, the frozen schedule and the principal are not touched, and a
 * change can't start before the current month, so no past month's dues move.
 * Only the loan document is written (literal next `version`, so a stale
 * device's change is rejected).
 */
export function buildLoanAllocationChange(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  loan: GroupLoan | null | undefined,
  input: LoanAllocationChangeInput
): GroupFundWriteResult {
  const loanIssues = activeLoanIssues(fund, loan);
  if (loanIssues.length > 0) return { ok: false, issues: loanIssues };
  const active = loan!;
  const issues: GroupFundIssue[] = [];
  if (groupFundStatus(fund) === "archived") issues.push("fund_archived");
  if (input.approved !== true) issues.push("approval_required");
  if (input.savingsPerMember !== undefined && !active.savingsPurposeId) issues.push("savings_invalid");
  if (issues.length > 0) return { ok: false, issues };
  const appended = appendGroupLoanAllocation(
    active,
    {
      effectivePeriod: input.effectivePeriod,
      memberIds: input.memberIds,
      savingsPerMember: input.savingsPerMember,
      approvedAtMs: ctx.nowMs,
      approvedBy: ctx.uid,
      note: optionalText(input.note),
    },
    localPeriod(ctx.nowMs)
  );
  if (!appended.ok) return { ok: false, issues: appended.issues };
  const memberIssues = loanMemberIssues(fund, input.memberIds, input.effectivePeriod);
  if (memberIssues.length > 0) return { ok: false, issues: memberIssues };
  return {
    ok: true,
    plan: {
      fundId: fund.id,
      mode: "none",
      fields: {},
      increments: {},
      version: { kind: "increment" },
      events: [],
      accountEntries: [],
      balanceLegs: [],
      loan: {
        loanId: active.id,
        mode: "update",
        fields: { allocations: appended.allocations.map((a) => stripUndefined(a)) },
        increments: {},
        version: { kind: "expect", next: (active.version ?? 0) + 1 },
      },
      nowMs: ctx.nowMs,
    },
  };
}

/**
 * Closes a fully repaid loan: the loan is marked closed (its schedule,
 * allocations, totals and events stay as history), its repayment purpose is
 * archived, and the fund's `activeLoanId` is cleared so a new loan can start.
 * No write-off in release 1: any outstanding principal refuses the close.
 * Money still in the purpose (e.g. an overpayment) stays held and can be moved
 * with a purpose transfer.
 */
export function buildCloseGroupLoan(
  ctx: GroupFundWriteContext,
  fund: GroupFund,
  loan: GroupLoan | null | undefined
): GroupFundWriteResult {
  const loanIssues = activeLoanIssues(fund, loan);
  if (loanIssues.length > 0) return { ok: false, issues: loanIssues };
  const active = loan!;
  if (Math.abs(roundMoney(active.totals.outstanding)) > 0.005) return fail("loan_outstanding");
  // The repayment and proceeds purposes are archived; savings stay open (they belong to the members).
  const archive = new Set([active.purposeId, active.proceedsPurposeId].filter(Boolean));
  const purposes = fund.purposes.map((p) => (archive.has(p.id) ? { ...p, archived: true } : p));
  return {
    ok: true,
    plan: {
      fundId: fund.id,
      mode: "update",
      fields: { purposes: cleanPurposes(purposes), activeLoanId: null },
      increments: {},
      version: { kind: "expect", next: (fund.version ?? 0) + 1 },
      events: [],
      accountEntries: [],
      balanceLegs: [],
      loan: {
        loanId: active.id,
        mode: "update",
        fields: { status: "closed", closedAtMs: ctx.nowMs },
        increments: {},
        version: { kind: "expect", next: (active.version ?? 0) + 1 },
      },
      nowMs: ctx.nowMs,
    },
  };
}

// ---------------------------------------------------------------------------
// Plan → outbox ops
// ---------------------------------------------------------------------------

/** Firestore field-value factories, injected so this module stays SDK-free. */
export type GroupFundSentinels = {
  serverTimestamp: () => unknown;
  increment: (n: number) => unknown;
};

export const groupFundPath = (uid: string, fundId: string) => `users/${uid}/groupFunds/${fundId}`;
export const groupFundEventPath = (uid: string, eventId: string) => `users/${uid}/groupFundEvents/${eventId}`;
export const groupFundAccountEntryPath = (uid: string, entryId: string) => `users/${uid}/accountEntries/${entryId}`;
export const groupFundLoanPath = (uid: string, loanId: string) => `users/${uid}/groupFundLoans/${loanId}`;

/**
 * The fund, its events and its account entries, as one batch. Stamps
 * createdAt / updatedAt with server timestamps (READ_MODEL_RULES R1.2). The
 * account balance ops for `plan.balanceLegs` are added by the caller.
 */
export function groupFundWritePlanToOps(
  uid: string,
  plan: GroupFundWritePlan,
  s: GroupFundSentinels
): MutationOp[] {
  const ops: MutationOp[] = [];
  if (plan.mode === "none") {
    // A loan-only change (allocation): the fund document isn't written.
  } else if (plan.mode === "create") {
    ops.push({
      op: "set",
      ref: { path: groupFundPath(uid, plan.fundId) },
      data: { ...plan.fields, createdAt: s.serverTimestamp(), updatedAt: s.serverTimestamp() },
    });
  } else {
    const data: Record<string, unknown> = { ...plan.fields, updatedAt: s.serverTimestamp() };
    for (const [path, delta] of Object.entries(plan.increments)) data[path] = s.increment(delta);
    data.version = plan.version.kind === "increment" ? s.increment(1) : plan.version.next;
    ops.push({ op: "update", ref: { path: groupFundPath(uid, plan.fundId) }, data });
  }
  for (const e of plan.events) {
    const { id, ...rest } = e;
    ops.push({
      op: "set",
      ref: { path: groupFundEventPath(uid, id) },
      data: { ...stripUndefined(rest), createdAt: s.serverTimestamp(), updatedAt: s.serverTimestamp() },
    });
  }
  for (const entry of plan.accountEntries) {
    const { id, ...rest } = entry;
    ops.push({
      op: "set",
      ref: { path: groupFundAccountEntryPath(uid, id) },
      data: { ...stripUndefined(rest), createdAt: s.serverTimestamp(), updatedAt: s.serverTimestamp() },
    });
  }
  if (plan.loan) {
    const loan = plan.loan;
    const ref = { path: groupFundLoanPath(uid, loan.loanId) };
    if (loan.mode === "create") {
      ops.push({ op: "set", ref, data: { ...loan.fields, createdAt: s.serverTimestamp(), updatedAt: s.serverTimestamp() } });
    } else {
      const data: Record<string, unknown> = { ...loan.fields, updatedAt: s.serverTimestamp() };
      for (const [path, delta] of Object.entries(loan.increments)) data[path] = s.increment(delta);
      data.version = loan.version.kind === "increment" ? s.increment(1) : loan.version.next;
      ops.push({ op: "update", ref, data });
    }
  }
  return ops;
}
