import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { journalBalanceOps } from "../services/ledger/journalBalanceOps";
import type { GroupFund, GroupFundEvent } from "../shared/types/groupFund";
import type { GroupLoan } from "../shared/types/groupFundLoan";
import type { MutationOp } from "../shared/types/mutations";
import { reconcileGroupFund } from "../shared/utils/groupFundMath";
import {
  buildCloseGroupLoan,
  buildCreateGroupLoan,
  buildCreateGroupFund,
  buildEditGroupFund,
  buildLoanAllocationChange,
  buildLoanDisbursement,
  buildLoanRepayment,
  buildLoanRepaymentCorrection,
  buildOpening,
  buildPurposeTransfer,
  buildReopenGroupLoan,
  buildReversal,
  groupFundWritePlanToOps,
  type CreateGroupLoanInput,
  type GroupFundWritePlan,
  type GroupFundWriteResult,
} from "../shared/utils/groupFundWrites";
import { reconcileGroupLoan } from "../shared/utils/groupLoanMath";

/**
 * Group Loan Phase 3A — firestore.rules ("Group Loan Phase 3A" section).
 * Every app write is built by the real shared/utils/groupFundWrites builders,
 * so these tests prove the app's batches pass and forged ones fail, the same
 * discipline as firestore/groupFunds.rules.test.ts.
 */

const PROJECT_ID = "spendly-group-loans";
const OWNER = "u-owner";
const OTHER = "u-other";

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync("firestore.rules", "utf8"),
      host: "127.0.0.1",
      port: Number(process.env.FIRESTORE_EMULATOR_PORT ?? 8080),
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore() as unknown as Firestore;
    for (const id of ["hdfc", "cash"]) {
      await setDoc(doc(db, "users", OWNER, "accounts", id), {
        name: id,
        typeId: "bank",
        openingBalance: 200_000,
        currentBalance: 200_000,
        balanceInitialized: true,
        balanceAsOfDate: "2025-01-01",
      });
    }
  });
});

const sentinels = { serverTimestamp, increment };
let clock = 1_700_000_000_000;
const ctx = (eventId: string, nowMs = (clock += 10)) => ({ uid: OWNER, nowMs, eventId });

function plan(result: GroupFundWriteResult): GroupFundWritePlan {
  if (!result.ok) throw new Error(`builder refused: ${result.issues.join(",")}`);
  return result.plan;
}
const issuesOf = (result: GroupFundWriteResult) => (result.ok ? [] : result.issues);

function ownerDb(): Firestore {
  return env.authenticatedContext(OWNER).firestore() as unknown as Firestore;
}
function otherDb(): Firestore {
  return env.authenticatedContext(OTHER).firestore() as unknown as Firestore;
}

const accountInfo = new Map(
  ["hdfc", "cash"].map((id) => [
    id,
    { isCreditCard: false, oldBalance: 200_000, oldOutstanding: 0, needsInitialization: false, exists: true, balanceAsOfDate: "2025-01-01" },
  ])
);

/** The batch the store commits: fund/loan + events + entries + account balance ops. */
function appOps(p: GroupFundWritePlan): MutationOp[] {
  return [...groupFundWritePlanToOps(OWNER, p, sentinels), ...journalBalanceOps(OWNER, p.balanceLegs, accountInfo, "2026-11-30")];
}

async function commitOps(db: Firestore, ops: MutationOp[]) {
  const batch = writeBatch(db);
  for (const op of ops) {
    const ref = doc(db, op.ref.path);
    if (op.op === "set") batch.set(ref, op.data);
    else if (op.op === "update") batch.update(ref, op.data as Record<string, unknown>);
    else batch.delete(ref);
  }
  await batch.commit();
}
const commit = (db: Firestore, p: GroupFundWritePlan) => commitOps(db, appOps(p));

async function read<T>(...path: string[]): Promise<T | undefined> {
  let out: T | undefined;
  await env.withSecurityRulesDisabled(async (c) => {
    const snap = await getDocFromServer(doc(c.firestore() as unknown as Firestore, path.join("/")));
    out = snap.exists() ? ({ id: snap.id, ...(snap.data() as object) } as T) : undefined;
  });
  return out;
}
const readFund = async () => (await read<GroupFund>("users", OWNER, "groupFunds", "f1"))!;
const readLoan = async (id = "L1") => (await read<GroupLoan>("users", OWNER, "groupFundLoans", id))!;
const readEvent = async (id: string) => (await read<GroupFundEvent>("users", OWNER, "groupFundEvents", id))!;

async function createFund(db = ownerDb()) {
  await commit(
    db,
    plan(
      buildCreateGroupFund(ctx("unused"), "f1", {
        name: "Dokra",
        purposes: [{ id: "podupu", name: "Podupu", cadence: "monthly" }],
        members: [
          { id: "m1", name: "Ravi" },
          { id: "m2", name: "Sita" },
        ],
      })
    )
  );
}

const loanInput = (over: Partial<CreateGroupLoanInput> = {}): CreateGroupLoanInput => ({
  loanId: "L1",
  name: "SBI loan",
  mode: "total",
  groupPrincipal: 120_000,
  interestBearingPrincipal: 100_000,
  annualRatePct: 12,
  tenureMonths: 12,
  firstPeriod: "2026-01",
  memberIds: ["m1", "m2"],
  ...over,
});

async function createLoan(fund?: GroupFund, over: Partial<CreateGroupLoanInput> = {}) {
  const f = fund ?? (await readFund());
  await assertSucceeds(commit(ownerDb(), plan(buildCreateGroupLoan(ctx("create"), f, loanInput(over)))));
}

/** Loan with ₹1,10,000 already held in its repayment purpose (an opening), so repayments can be recorded. */
async function loanWithFundsHeld() {
  await createFund();
  await createLoan();
  await assertSucceeds(
    commit(ownerDb(), plan(buildOpening(ctx("open"), await readFund(), { purposeId: "L1-loan", amount: 110_000, date: "2026-01-01", accountId: "hdfc" })))
  );
}

describe("loan creation", () => {
  it("lets the owner create a loan: both principals, the frozen schedule and the first allocation stored, fund points at it", async () => {
    await createFund();
    await createLoan();
    const fund = await readFund();
    expect(fund.activeLoanId).toBe("L1");
    const loan = await readLoan();
    expect(loan).toMatchObject({
      fundId: "f1",
      sanctionedPrincipal: 120_000,
      interestBearingPrincipal: 100_000,
      status: "active",
      version: 1,
    });
    expect(loan.schedule).toHaveLength(12);
    expect(loan.totals).toEqual({ principalRepaid: 0, interestPaid: 0, outstanding: 100_000 });
    expect(loan.allocations).toEqual([
      expect.objectContaining({ effectivePeriod: "2026-01", memberIds: ["m1", "m2"], approvedBy: OWNER }),
    ]);
  });

  it("refuses another user, and refuses creating a loan that doesn't point the fund back at it", async () => {
    await createFund();
    const other = await env.authenticatedContext(OTHER).firestore();
    await assertFails(createFund(other as unknown as Firestore));
    const fund = await readFund();
    const p = plan(buildCreateGroupLoan(ctx("create"), fund, loanInput()));
    // The fund-side half of the write is dropped: the loan can't prove the fund points at it.
    const loanOnly = appOps(p).filter((o) => o.ref.path.includes("/groupFundLoans/"));
    await assertFails(commitOps(ownerDb(), loanOnly));
    // Conversely, the fund update alone (no loan doc) is refused too.
    const fundOnly = appOps(p).filter((o) => o.ref.path.includes("/groupFunds/"));
    await assertFails(commitOps(ownerDb(), fundOnly));
  });

  it("rejects a forged loan: interest-bearing principal above sanctioned, bad rate/tenure, wrong outstanding", async () => {
    await createFund();
    const fund = await readFund();
    const tamper = (mutate: (p: GroupFundWritePlan) => void) => {
      const p = plan(buildCreateGroupLoan(ctx("create"), fund, loanInput()));
      mutate(p);
      return p;
    };
    await assertFails(commit(ownerDb(), tamper((p) => { p.loan!.fields.interestBearingPrincipal = 150_000; })));
    await assertFails(commit(ownerDb(), tamper((p) => { p.loan!.fields.annualRatePct = 50; })));
    await assertFails(commit(ownerDb(), tamper((p) => { p.loan!.fields.tenureMonths = 200; })));
    await assertFails(commit(ownerDb(), tamper((p) => { (p.loan!.fields.totals as { outstanding: number }).outstanding = 1; })));
    await assertFails(
      commit(
        ownerDb(),
        tamper((p) => {
          (p.loan!.fields.totals as Record<string, unknown>).disbursedPrincipal = 50_000;
        })
      )
    );
  });

  it("refuses a second active loan even forged directly (the fund can't point at two loans)", async () => {
    await createFund();
    await createLoan();
    // The app itself refuses to even build this plan (loan_active_exists);
    // to prove the RULES independently refuse it too, build as if the device
    // doesn't yet know L1 is active, against the real (L1-active) fund.
    const asIfNoActiveLoan: GroupFund = { ...(await readFund()), activeLoanId: undefined };
    const p = plan(buildCreateGroupLoan(ctx("create2"), asIfNoActiveLoan, loanInput({ loanId: "L2", name: "Canara loan", firstPeriod: "2026-06" })));
    await assertFails(commit(ownerDb(), p));
  });

  it("another user can't read or create against this fund's loan", async () => {
    await createFund();
    await createLoan();
    await assertFails(getDoc(doc(otherDb(), "users", OWNER, "groupFundLoans", "L1")));
  });
});

describe("the frozen principals and schedule never change", () => {
  it("an allocation change can't also touch the principal or schedule", async () => {
    await createFund();
    await createLoan();
    const loan = await readLoan();
    const p = plan(buildLoanAllocationChange(ctx("alloc"), await readFund(), loan, { effectivePeriod: "2026-02", memberIds: ["m1"], approved: true }));
    (p.loan!.fields as Record<string, unknown>).interestBearingPrincipal = 1;
    await assertFails(commit(ownerDb(), p));
  });

  it("a direct update attempt that changes the schedule or a principal is refused, whatever else it claims to do", async () => {
    await createFund();
    await createLoan();
    await assertFails(updateDoc(doc(ownerDb(), "users", OWNER, "groupFundLoans", "L1"), { sanctionedPrincipal: 1, version: increment(1) }));
    await assertFails(updateDoc(doc(ownerDb(), "users", OWNER, "groupFundLoans", "L1"), { schedule: [], version: increment(1) }));
  });

  it("never deletable, even closed", async () => {
    await createFund();
    await createLoan();
    await assertFails(deleteDoc(doc(ownerDb(), "users", OWNER, "groupFundLoans", "L1")));
  });
});

describe("disbursement", () => {
  it("raises held in proceeds and the loan's disbursedPrincipal — never a personal account credit", async () => {
    await createFund();
    await createLoan();
    const p = plan(buildLoanDisbursement(ctx("d1"), await readFund(), await readLoan(), { amount: 100_000, date: "2026-01-02" }));
    // Phase 3A.2: a loan-tracking event only — no accountEntries row, no balance leg.
    expect(p.accountEntries).toEqual([]);
    expect(p.balanceLegs).toEqual([]);
    await assertSucceeds(commit(ownerDb(), p));
    const fund = await readFund();
    expect(fund.totals.held).toBe(100_000);
    expect(fund.byPurpose["L1-prc"].held).toBe(100_000);
    expect(fund.heldByAccount).toEqual({});
    const loan = await readLoan();
    expect(loan.totals.disbursedPrincipal).toBe(100_000);
    // Neither tracked account's real balance moved.
    const hdfc = await read<{ currentBalance: number }>("users", OWNER, "accounts", "hdfc");
    const cash = await read<{ currentBalance: number }>("users", OWNER, "accounts", "cash");
    expect(hdfc?.currentBalance).toBe(200_000);
    expect(cash?.currentBalance).toBe(200_000);
    expect(reconcileGroupFund(fund, [await readEvent("d1")])).toEqual([]);
    expect(reconcileGroupLoan(loan, [await readEvent("d1")])).toEqual([]);
  });

  it("refuses a second disbursement and more than the sanctioned principal", async () => {
    await createFund();
    await createLoan();
    await commit(ownerDb(), plan(buildLoanDisbursement(ctx("d1"), await readFund(), await readLoan(), { amount: 100_000, date: "2026-01-02" })));
    // The app itself already refuses a second disbursement (loan_already_disbursed);
    // build as if the device hasn't seen the first one, to test the rules independently.
    const asIfUndisbursed = { ...(await readLoan()), totals: { ...(await readLoan()).totals, disbursedPrincipal: 0 } };
    const second = plan(buildLoanDisbursement(ctx("d2"), await readFund(), asIfUndisbursed, { amount: 10_000, date: "2026-01-03" }));
    await assertFails(commit(ownerDb(), second));
    const loan2 = await readLoan();
    expect(loan2.totals.disbursedPrincipal).toBe(100_000);
  });

  it("rejects a disbursement that forges held/account amounts without matching the event", async () => {
    await createFund();
    await createLoan();
    const p = plan(buildLoanDisbursement(ctx("d1"), await readFund(), await readLoan(), { amount: 100_000, date: "2026-01-02" }));
    p.increments["totals.held"] = 999_999;
    p.increments["byPurpose.L1-prc.held"] = 999_999;
    await assertFails(commit(ownerDb(), p));
  });

  it("undoes exactly, and a fresh disbursement can be recorded afterwards", async () => {
    await createFund();
    await createLoan();
    await commit(ownerDb(), plan(buildLoanDisbursement(ctx("d1"), await readFund(), await readLoan(), { amount: 100_000, date: "2026-01-02" })));
    const target = await readEvent("d1");
    const rev = plan(buildReversal(ctx("x1"), await readFund(), { target, knownEvents: [target], date: "2026-01-03", loan: await readLoan() }));
    // Nothing to reverse on a real account — the original wrote no entry.
    expect(rev.accountEntries).toEqual([]);
    await assertSucceeds(commit(ownerDb(), rev));
    expect((await readLoan()).totals.disbursedPrincipal).toBe(0);
    expect((await read<{ currentBalance: number }>("users", OWNER, "accounts", "hdfc"))?.currentBalance).toBe(200_000);
    await assertSucceeds(
      commit(ownerDb(), plan(buildLoanDisbursement(ctx("d2"), await readFund(), await readLoan(), { amount: 110_000, date: "2026-01-04" })))
    );
    expect((await readLoan()).totals.disbursedPrincipal).toBe(110_000);
  });

  it("disbursement requires the loan to be active (can't record on a closed loan)", async () => {
    await createFund();
    await createLoan();
    await commit(ownerDb(), plan(buildOpening(ctx("open"), await readFund(), { purposeId: "L1-loan", amount: 110_000, date: "2026-01-01", accountId: "hdfc" })));
    await commit(ownerDb(), plan(buildLoanRepayment(ctx("rAll"), await readFund(), await readLoan(), { amount: 106_000, principalPart: 100_000, interestPart: 6000, date: "2026-01-25", accountId: "hdfc" })));
    await commit(ownerDb(), plan(buildCloseGroupLoan(ctx("close"), await readFund(), await readLoan())));
    const fundNow = await readFund();
    const asIfActive: GroupFund = {
      ...fundNow,
      activeLoanId: "L1",
      purposes: fundNow.purposes.map((p) => (p.id === "L1-prc" ? { ...p, archived: false } : p)),
    };
    const p = plan(buildLoanDisbursement(ctx("d1"), asIfActive, { ...(await readLoan()), status: "active" }, { amount: 1, date: "2026-02-01" }));
    await assertFails(commit(ownerDb(), p));
  });
});

// Group Loan Phase 6A (docs/GROUP_LOAN_PHASE_6A.md): the organiser-advance
// mechanic was retired — `LoanRepaymentInput` no longer carries `advance`,
// and `buildAdvanceReimbursement` no longer exists (Phase 5F found the
// mechanic created a personal lending relationship the organiser should
// never have to carry). `firestore.rules` itself is UNCHANGED this phase —
// the DIAGNOSTIC tests below, which document real, still-current rule
// behavior for an advance-shaped write, are kept, but since the app can no
// longer build such a write at all, they now construct the shape by hand
// (an ordinary plan, patched to look like the pre-6A one) rather than via
// the removed builder parameter. This remains useful: the three-way
// trusted-backend architecture these DIAGNOSTIC tests document
// (docs/GROUP_LOAN_PHASE_3A_3.md) still exists for `correct_repayment`,
// unaffected by Phase 6A, and the rule functions themselves
// (`groupFundLoanAdvanceRepaidDelta`, the `advanced`/`advanceRepaid` bound)
// are untouched, so their behavior is still worth documenting accurately.
describe("repayment with an organiser advance (Phase 3A.3: one event, no companion — historical shape only since Phase 6A)", () => {
  async function shortfall() {
    await createFund();
    await createLoan();
    // Historically, only ₹7,000 of member dues arrived toward this ₹10,000
    // installment, with the organiser's own ₹3,000 covering the rest. Since
    // Phase 6A, `buildLoanRepayment` can no longer build that shortfall
    // itself — so the full ₹10,000 is seeded as real held money here, and
    // `advanceShapedRepaymentPlan` below relabels ₹3,000 of it as a
    // historical advance after the fact, purely to keep exercising
    // `firestore.rules`' own (unchanged) handling of that shape.
    await assertSucceeds(
      commit(ownerDb(), plan(buildOpening(ctx("open"), await readFund(), { purposeId: "L1-loan", amount: 10_000, date: "2026-01-01", accountId: "hdfc" })))
    );
  }

  /**
   * Phase 6A: `buildLoanRepayment` no longer has any advance-aware code
   * path. Builds an ordinary repayment plan and patches it to the exact
   * shape the retired builder used to produce, so the rule-budget findings
   * below (about `firestore.rules`, unchanged this phase) remain accurately
   * tested against a real plan shape, not a guess.
   */
  async function advanceShapedRepaymentPlan() {
    const p = plan(
      buildLoanRepayment(ctx("r1"), await readFund(), await readLoan(), {
        amount: 10_000,
        principalPart: 8800,
        interestPart: 1200,
        date: "2026-01-25",
        accountId: "hdfc",
      })
    );
    p.events[0] = { ...p.events[0], advanceAmount: 3000 };
    p.loan!.increments["totals.advanced"] = 3000;
    return p;
  }

  // KNOWN LIMITATION (docs/GROUP_LOAN_PHASE_3A_3.md): an exact per-write
  // check that the loan's stored `totals.advanced` delta matches the event's
  // own `advanceAmount` was attempted and measured to push every ordinary
  // disbursement and repayment write over the emulator's rule-evaluation
  // budget, not just advance/correction ones. It was reverted; `advanced`
  // is validated only by the same global bound `advanceRepaid` already was
  // (groupFundLoanTotalsOk: both non-negative, advanceRepaid <= advanced).
  it("rejects a negative advanced total (the bound the global check still enforces)", async () => {
    await shortfall();
    const p = await advanceShapedRepaymentPlan();
    p.loan!.increments["totals.advanced"] = -3000;
    await assertFails(commit(ownerDb(), p));
  });

  // Recording this write is itself refused by the emulator's rule-evaluation
  // budget (the probe below). The state it would have produced is seeded
  // directly, bypassing rules, so the reversal path can still be checked.
  it("DIAGNOSTIC: measures whether this write fits the emulator's rule-evaluation budget", async () => {
    await shortfall();
    const p = await advanceShapedRepaymentPlan();
    // KNOWN LIMITATION (docs/GROUP_LOAN_PHASE_3A_3.md): measured, not assumed
    // — a single-event repayment-with-advance still exceeds the emulator's
    // 1000-expression rule-evaluation budget. Collapsing the Phase 2.1
    // companion `organiser_advance` event into this one event (the whole
    // point of Phase 3A.3) removed a second document's worth of validation,
    // but the one remaining event's own extra, conditionally-evaluated
    // `advanceAmount` bound was still enough to tip this write over, even
    // after folding it into the existing split-pairing clause (reusing its
    // kind check) and trying several cheaper forms. Every safe trim measured
    // identical: still refused. (Phase 6A: moot in practice now, since the
    // app can no longer build this write at all — kept only because
    // firestore.rules itself is unchanged and this documents its real
    // behavior.)
    await assertFails(commit(ownerDb(), p));
  });

  // KNOWN LIMITATION (docs/GROUP_LOAN_PHASE_3A_3.md): reversing a
  // repayment-with-advance is ALSO currently refused by the same budget
  // ceiling — measured, not assumed. The state it would undo is seeded
  // directly (bypassing rules, since recording it is itself budget-limited
  // per the DIAGNOSTIC test above), so the reversal's own write is the only
  // thing under test here.
  it("DIAGNOSTIC: reversing it is also refused by the emulator's rule-evaluation budget", async () => {
    await shortfall();
    const p = await advanceShapedRepaymentPlan();
    await env.withSecurityRulesDisabled(async (c) => {
      await commitOps(c.firestore() as unknown as Firestore, appOps(p));
    });
    const target = await readEvent("r1");
    const rev = plan(buildReversal(ctx("x1"), await readFund(), { target, knownEvents: [target], date: "2026-01-26", loan: await readLoan() }));
    await assertFails(commit(ownerDb(), rev));
  });

  // Phase 6D (docs/GROUP_LOAN_PHASE_6D.md) restored this test — deleted by
  // Phase 6A along with `buildAdvanceReimbursement` — to prove Phase 6C's
  // Finding A (docs/GROUP_LOAN_PHASE_6C_AUDIT.md): a forged, mismatched
  // `totals.advanceRepaid` increment rode along with a hand-crafted, brand
  // NEW `advance_repayment` event and was accepted, since
  // `groupFundLoanMoneyUpdate` never tied that field to its event.
  //
  // Phase 6F (docs/GROUP_LOAN_PHASE_6F.md, following the feasibility
  // investigation in docs/GROUP_LOAN_PHASE_6E_FEASIBILITY.md) closed
  // exactly this shape: `'advance_repayment'` was removed from
  // `groupFundEventKinds()`'s top-level CREATION whitelist, so no new
  // standalone `advance_repayment` event — forged or legitimate — can ever
  // be created again. This test now proves that: the identical write this
  // test used to prove `assertSucceeds` for is refused outright, before the
  // forged amount is even considered, because the EVENT's own `kind` is no
  // longer an allowed value for a create.
  //
  // What remains, deliberately unclosed (Finding A's narrower residual, see
  // Phase 6E §6/§7): `totals.advanced`/`totals.advanceRepaid` are still not
  // tied to their event's own amount on a REVERSAL of a historical
  // `advance_repayment` event that already exists from before Phase 6A/6F.
  // `groupFundLoanMoneyUpdate` was deliberately left untouched this phase
  // (Phase 6E measured that any added clause there, even a cheap,
  // no-extra-read one, breaks disbursement/closing/reopening/corrections/
  // concurrency) — closing that narrower, bounded, non-growing residual
  // would need a trusted backend, not a rules change, and is out of this
  // phase's scope.
  it("rejects creating a brand new advance_repayment event outright, forged amount or not (Phase 6F closes Finding A's one reachable shape)", async () => {
    await shortfall();
    await env.withSecurityRulesDisabled(async (c) => {
      await updateDoc(doc(c.firestore() as unknown as Firestore, "users", OWNER, "groupFundLoans", "L1"), {
        "totals.advanced": 3000,
      });
    });

    const eventAmount = 500;
    const event: GroupFundEvent = {
      id: "back",
      fundId: "f1",
      kind: "advance_repayment",
      amount: eventAmount,
      purposeId: "L1-loan",
      date: "2026-02-10",
      accountId: "hdfc",
      loanId: "L1",
      actorUid: OWNER,
      createdAtMs: 1,
    };
    const p: GroupFundWritePlan = {
      fundId: "f1",
      mode: "update",
      fields: { lastEventId: "back" },
      // The fund's own bookkeeping for this event's real amount — exact,
      // the same shape `groupFundHeldDelta`/`effectIncrements` compute for it.
      increments: {
        "totals.advancesRepaid": eventAmount,
        "byPurpose.L1-loan.advancesRepaid": eventAmount,
        "totals.held": -eventAmount,
        "byPurpose.L1-loan.held": -eventAmount,
        "heldByAccount.hdfc": -eventAmount,
      },
      version: { kind: "increment" },
      events: [event],
      accountEntries: [],
      balanceLegs: [],
      loan: {
        loanId: "L1",
        mode: "update",
        fields: { lastEventId: "back" },
        // Forged: claims ₹3,000 was paid back when the linked event itself
        // represents only ₹500 — kept from Phase 6D's test on purpose, to
        // prove the whole shape is refused regardless of the amount, not
        // merely because the amount happens to look suspicious.
        increments: { "totals.advanceRepaid": 3000 },
        version: { kind: "increment" },
      },
      nowMs: 1,
    };
    await assertFails(commit(ownerDb(), p));
  });
});

// Group Loan Phase 5C/5D's "organiser advance reimbursement" describe block
// (positive/negative tests of `buildAdvanceReimbursement`) was removed in
// Phase 6A along with the function it tested — see
// docs/GROUP_LOAN_PHASE_6A.md. The `advanceRepaid`-vs-event gap those tests
// documented (docs/GROUP_LOAN_PHASE_5C.md, GROUP_LOAN_PHASE_5D.md) is now
// moot: with no builder able to produce a new `advance_repayment` event,
// there is nothing left to misreport. The negative test for a forged,
// standalone `advance_repayment` event (below, "loan event kinds") still
// applies and is unaffected.

describe("allocation changes", () => {
  it("appends a new, approved split; earlier months and the schedule are untouched", async () => {
    await createFund();
    await createLoan();
    const loan = await readLoan();
    const p = plan(buildLoanAllocationChange(ctx("alloc"), await readFund(), loan, { effectivePeriod: "2026-02", memberIds: ["m1"], approved: true }));
    await assertSucceeds(commit(ownerDb(), p));
    const after = await readLoan();
    expect(after.allocations).toHaveLength(2);
    expect(after.allocations[0]).toEqual(loan.allocations[0]);
    expect(after.allocations[1]).toMatchObject({ effectivePeriod: "2026-02", memberIds: ["m1"], approvedBy: OWNER });
    expect(after.schedule).toEqual(loan.schedule);
  });

  it("rejects a rewrite of an earlier allocation hidden inside an append", async () => {
    await createFund();
    await createLoan();
    const loan = await readLoan();
    const p = plan(buildLoanAllocationChange(ctx("alloc"), await readFund(), loan, { effectivePeriod: "2026-02", memberIds: ["m1"], approved: true }));
    const forged = { ...p, loan: { ...p.loan!, fields: { allocations: [{ ...loan.allocations[0], memberIds: ["m2"] }, (p.loan!.fields.allocations as unknown[])[1]] } } };
    await assertFails(commit(ownerDb(), forged));
  });

  it("rejects an approvedBy that isn't the authenticated user", async () => {
    await createFund();
    await createLoan();
    const loan = await readLoan();
    const p = plan(buildLoanAllocationChange(ctx("alloc"), await readFund(), loan, { effectivePeriod: "2026-02", memberIds: ["m1"], approved: true }));
    const allocations = p.loan!.fields.allocations as Record<string, unknown>[];
    allocations[1] = { ...allocations[1], approvedBy: OTHER };
    await assertFails(commit(ownerDb(), p));
  });
});

describe("closing and reopening", () => {
  async function closedLoan() {
    await loanWithFundsHeld();
    await commit(ownerDb(), plan(buildLoanRepayment(ctx("rAll"), await readFund(), await readLoan(), { amount: 106_000, principalPart: 100_000, interestPart: 6000, date: "2026-01-25", accountId: "hdfc" })));
    await assertSucceeds(commit(ownerDb(), plan(buildCloseGroupLoan(ctx("close"), await readFund(), await readLoan()))));
  }

  it("refuses to close while principal is outstanding", async () => {
    await createFund();
    await createLoan();
    expect(issuesOf(buildCloseGroupLoan(ctx("close"), await readFund(), await readLoan()))).toEqual(["loan_outstanding"]);
  });

  // KNOWN ISSUE (docs/GROUP_LOAN_PHASE_3A.md): closing a loan reached via this
  // exact fund+loan+opening+repayment+close sequence intermittently fails
  // against the emulator with the same "maximum of 1000 expressions" error
  // seen on the organiser-advance and correction paths, even though a close
  // alone is one of the cheapest loan writes (no money-update branch at all).
  // Needs further investigation — possibly specific to this emulator version
  // rather than production Firestore. Left in (not skipped) so CI keeps
  // surfacing it rather than hiding it.
  it("closes a fully repaid loan and clears the fund's pointer", async () => {
    await closedLoan();
    const fund = await readFund();
    expect(fund.activeLoanId).toBeNull();
    const loan = await readLoan();
    expect(loan.status).toBe("closed");
  });

  it("no money can move against a closed loan, and a plain undo of its last repayment is refused", async () => {
    await closedLoan();
    expect(issuesOf(buildLoanRepayment(ctx("x"), await readFund(), await readLoan(), { amount: 1, principalPart: 1, interestPart: 0, date: "2026-02-01", accountId: "hdfc" }))).toEqual(["loan_closed"]);
    const target = await readEvent("rAll");
    // buildReversal itself refuses to undo a repayment on a closed loan
    // (loan_closed); build as if the device hasn't seen the close, to test
    // the rules independently.
    const asIfActive = { ...(await readLoan()), status: "active" as const };
    const rev = plan(buildReversal(ctx("undo"), await readFund(), { target, knownEvents: [target], date: "2026-02-01", loan: asIfActive }));
    await assertFails(commit(ownerDb(), rev));
  });

  it("reopening requires a reason and approval, and is refused while another loan is active", async () => {
    await closedLoan();
    const loan = await readLoan();
    expect(issuesOf(buildReopenGroupLoan(ctx("r1"), await readFund(), loan, { approved: true, reason: "" }))).toEqual(["reason_required"]);
    const ok = plan(buildReopenGroupLoan(ctx("r2"), await readFund(), loan, { approved: true, reason: "Bank reversed the final EMI" }));
    await assertSucceeds(commit(ownerDb(), ok));
    const reopened = await readLoan();
    expect(reopened.status).toBe("active");
    expect(reopened.reopenHistory).toEqual([{ atMs: expect.any(Number), by: OWNER, reason: "Bank reversed the final EMI" }]);
    expect((await readFund()).activeLoanId).toBe("L1");

    // A second loan is now active; reopening again (after re-closing) must be refused.
    await commit(ownerDb(), plan(buildCloseGroupLoan(ctx("close2"), await readFund(), reopened)));
    await createLoan(await readFund(), { loanId: "L2", name: "Canara loan", firstPeriod: "2026-06" });
    // The app itself already refuses this (loan_active_exists, L2 is active);
    // build as if the device hasn't seen L2, to test the rules independently.
    const asIfNoActiveLoan: GroupFund = { ...(await readFund()), activeLoanId: undefined };
    const blocked = plan(buildReopenGroupLoan(ctx("r3"), asIfNoActiveLoan, await readLoan("L1"), { approved: true, reason: "Try again" }));
    await assertFails(commit(ownerDb(), blocked));
  });

  it("rejects a reopen whose history entry claims another user approved it", async () => {
    await closedLoan();
    const p = plan(buildReopenGroupLoan(ctx("r1"), await readFund(), await readLoan(), { approved: true, reason: "Fix" }));
    (p.loan!.fields.reopenHistory as Record<string, unknown>[])[0].by = OTHER;
    await assertFails(commit(ownerDb(), p));
  });

  it("keeps every earlier reopen when a second one is recorded", async () => {
    await closedLoan();
    let loan = await readLoan();
    await commit(ownerDb(), plan(buildReopenGroupLoan(ctx("r1"), await readFund(), loan, { approved: true, reason: "First" })));
    loan = await readLoan();
    await commit(ownerDb(), plan(buildCloseGroupLoan(ctx("close2"), await readFund(), loan)));
    loan = await readLoan();
    await assertSucceeds(commit(ownerDb(), plan(buildReopenGroupLoan(ctx("r2"), await readFund(), loan, { approved: true, reason: "Second" }))));
    const final = await readLoan();
    expect(final.reopenHistory!.map((h) => h.reason)).toEqual(["First", "Second"]);
  });
});

describe("corrections on a closed loan", () => {
  async function closedLoan() {
    await loanWithFundsHeld();
    await commit(ownerDb(), plan(buildLoanRepayment(ctx("rAll"), await readFund(), await readLoan(), { amount: 106_000, principalPart: 100_000, interestPart: 6000, date: "2026-01-25", accountId: "hdfc" })));
    await commit(ownerDb(), plan(buildCloseGroupLoan(ctx("close"), await readFund(), await readLoan())));
  }

  // KNOWN LIMITATION (docs/GROUP_LOAN_PHASE_3A.md): this write's batch (fund +
  // reversal event + new payout event + 2 account entries + loan + account)
  // was measured to exceed the Firestore emulator's rule-evaluation budget,
  // so it is currently REFUSED rather than accepted. The correction write
  // path is not enabled in the app until this is resolved.
  it("is currently refused by the emulator's rule-evaluation budget, not accepted", async () => {
    await closedLoan();
    const loan = await readLoan();
    const target = await readEvent("rAll");
    const p = plan(
      buildLoanRepaymentCorrection(ctx("fix"), await readFund(), loan, {
        target,
        knownEvents: [target],
        date: "2026-03-01",
        replacement: { amount: 105_500, principalPart: 100_000, interestPart: 5500, date: "2026-01-25", accountId: "hdfc" },
      })
    );
    await assertFails(commit(ownerDb(), p));
  });

  it("refuses a correction that changes the closed loan's principal", async () => {
    await closedLoan();
    const target = await readEvent("rAll");
    expect(
      issuesOf(
        buildLoanRepaymentCorrection(ctx("fix"), await readFund(), await readLoan(), {
          target,
          knownEvents: [target],
          date: "2026-03-01",
          replacement: { amount: 99_500, principalPart: 94_000, interestPart: 5500, date: "2026-01-25", accountId: "hdfc" },
        })
      )
    ).toEqual(["loan_correction_invalid"]);
  });

  it("the new payout can't ride without its companion reversal, or vice versa", async () => {
    await closedLoan();
    const target = await readEvent("rAll");
    const p = plan(
      buildLoanRepaymentCorrection(ctx("fix"), await readFund(), await readLoan(), {
        target,
        knownEvents: [target],
        date: "2026-03-01",
        replacement: { amount: 105_500, principalPart: 100_000, interestPart: 5500, date: "2026-01-25", accountId: "hdfc" },
      })
    );
    const withoutReversalEvent = appOps(p).filter(
      (o) => o.ref.path !== `users/${OWNER}/groupFundEvents/rev_rAll` && o.ref.path !== `users/${OWNER}/accountEntries/gf_rev_rAll`
    );
    await assertFails(commitOps(ownerDb(), withoutReversalEvent));
    const withoutNewPayoutEvent = appOps(p).filter(
      (o) => o.ref.path !== `users/${OWNER}/groupFundEvents/fix` && o.ref.path !== `users/${OWNER}/accountEntries/gf_fix`
    );
    await assertFails(commitOps(ownerDb(), withoutNewPayoutEvent));
  });

  // Also currently refused by the same budget limit — included so the second
  // loan's untouched state is asserted once this is fixed.
  it.skip("works while a different loan is active, and never touches it", async () => {
    await closedLoan();
    await createLoan(await readFund(), { loanId: "L2", name: "Canara loan", firstPeriod: "2026-06" });
    const l2Before = await readLoan("L2");
    const target = await readEvent("rAll");
    const p = plan(
      buildLoanRepaymentCorrection(ctx("fix"), await readFund(), await readLoan("L1"), {
        target,
        knownEvents: [target],
        date: "2026-03-01",
        replacement: { amount: 105_500, principalPart: 100_000, interestPart: 5500, date: "2026-01-25", accountId: "hdfc" },
      })
    );
    await assertSucceeds(commit(ownerDb(), p));
    expect(await readLoan("L2")).toEqual(l2Before);
    expect((await readFund()).activeLoanId).toBe("L2");
  });
});

describe("purpose transfers touching a loan require a reason", () => {
  it("the app's own authorised-and-reasoned transfer succeeds; stripping the note out underneath it is refused", async () => {
    await createFund();
    await createLoan(undefined, { savingsPerMember: 100 });
    await commit(ownerDb(), plan(buildOpening(ctx("open"), await readFund(), { purposeId: "L1-sav", amount: 500, date: "2026-01-01", accountId: "hdfc" })));
    const fund = await readFund();
    const p = plan(
      buildPurposeTransfer(ctx("t1"), fund, {
        fromPurposeId: "L1-sav",
        toPurposeId: "L1-loan",
        amount: 50,
        date: "2026-01-20",
        authorised: true,
        note: "Members agreed to use savings for the shortfall",
      })
    );
    await assertSucceeds(commit(ownerDb(), p));

    // A second, identical-looking transfer with the reason stripped out of
    // both event docs (as a forged client would have to do to dodge the
    // app's own gate) is refused by the rules independently.
    const p2 = plan(
      buildPurposeTransfer(ctx("t2"), await readFund(), {
        fromPurposeId: "L1-sav",
        toPurposeId: "L1-loan",
        amount: 50,
        date: "2026-01-21",
        authorised: true,
        note: "Members agreed to use savings for the shortfall",
      })
    );
    const stripped = {
      ...p2,
      events: p2.events.map((e) => ({ ...e, note: undefined })),
    };
    await assertFails(commit(ownerDb(), stripped));
  });

  it("an ordinary (non-loan) transfer never needs a reason", async () => {
    await createFund();
    const withOther = [...(await readFund()).purposes, { id: "other", name: "Other", cadence: "adhoc" as const }];
    await commit(ownerDb(), plan(buildEditGroupFund(ctx("e1"), await readFund(), { purposes: withOther })));
    await commit(ownerDb(), plan(buildOpening(ctx("open"), await readFund(), { purposeId: "podupu", amount: 500, date: "2026-01-01", accountId: "hdfc" })));
    await assertSucceeds(
      commit(ownerDb(), plan(buildPurposeTransfer(ctx("t1"), await readFund(), { fromPurposeId: "podupu", toPurposeId: "other", amount: 50, date: "2026-01-20" })))
    );
  });
});

describe("account entry source and account activity (regression)", () => {
  it("still allows ordinary manual account entries; a disbursement writes no entry to edit or delete", async () => {
    await createFund();
    await createLoan();
    await commit(ownerDb(), plan(buildLoanDisbursement(ctx("d1"), await readFund(), await readLoan(), { amount: 100_000, date: "2026-01-02" })));
    const db = ownerDb();
    // Phase 3A.2: no "gf_d1" accountEntries doc exists at all for a disbursement.
    expect(await read("users", OWNER, "accountEntries", "gf_d1")).toBeUndefined();
    const ref = doc(db, "users", OWNER, "accountEntries", "manual1");
    await assertSucceeds(setDoc(ref, { accountId: "hdfc", amount: 50, direction: "credit", date: "2026-01-05" }));
    await assertSucceeds(updateDoc(ref, { amount: 60 }));
    await assertSucceeds(deleteDoc(ref));
  });
});

describe("concurrency", () => {
  it("rejects a loan write built from a stale version", async () => {
    await createFund();
    await createLoan();
    const stale = await readLoan();
    await commit(ownerDb(), plan(buildLoanDisbursement(ctx("d1"), await readFund(), stale, { amount: 50_000, date: "2026-01-02" })));
    // A second disbursement built from the same stale loan snapshot is refused
    // both by the app (loan_already_disbursed) and, forced past that, by the version check.
    const forged = plan(buildLoanDisbursement(ctx("d2"), await readFund(), { ...stale, totals: { ...stale.totals, disbursedPrincipal: 0 } }, { amount: 1, date: "2026-01-03" }));
    await assertFails(commit(ownerDb(), forged));
  });
});

describe("loan event kinds (groupFundModel.rules.contract.test.ts keeps the base fund contract honest)", () => {
  it("accepts every loan event kind through its normal builder, and refuses a kind the builders never produce standalone", async () => {
    await createFund();
    await createLoan();
    const bogus: GroupFundEvent = {
      id: "bogus",
      fundId: "f1",
      kind: "advance_repayment",
      amount: 10,
      purposeId: "L1-loan",
      date: "2026-01-20",
      loanId: "L1",
      actorUid: OWNER,
      createdAtMs: 1,
    };
    const ops = groupFundWritePlanToOps(OWNER, { fundId: "f1", mode: "none", fields: {}, increments: {}, version: { kind: "increment" }, events: [bogus], accountEntries: [], balanceLegs: [], nowMs: 1 }, sentinels);
    await assertFails(commitOps(ownerDb(), ops));
  });
});
