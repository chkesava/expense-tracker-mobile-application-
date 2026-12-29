import { beforeEach, describe, expect, it, vi } from "vitest";

type FakeRef = { path: string };
type Write = {
  path: string;
  data: Record<string, unknown>;
  kind: "set" | "update";
};

const docs = new Map<string, Record<string, unknown>>();

vi.mock("firebase/firestore", () => ({
  doc: (dbOrRef: unknown, ...segments: string[]) => {
    if (
      segments.length === 0 &&
      dbOrRef &&
      typeof dbOrRef === "object" &&
      "path" in dbOrRef
    ) {
      return { path: `${(dbOrRef as FakeRef).path}/evt-1` };
    }
    return { path: segments.join("/") };
  },
  collection: (_db: unknown, ...segments: string[]) => ({
    path: segments.join("/"),
  }),
  getDoc: vi.fn(async (ref: FakeRef) => ({
    exists: () => docs.has(ref.path),
    data: () => docs.get(ref.path),
  })),
  getDocFromCache: vi.fn(async (ref: FakeRef) => ({
    exists: () => docs.has(ref.path),
    data: () => docs.get(ref.path),
  })),
  increment: (n: number) => ({ __increment: n }),
  deleteField: () => ({ __deleteField: true }),
  serverTimestamp: () => ({ __serverTimestamp: true }),
  writeBatch: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({
  getFirestoreDb: () => ({ __db: true }),
}));

vi.mock("@/lib/commitMutations", () => ({
  commitMutations: async (
    _uid: string,
    ops: Array<{
      op: "set" | "update" | "delete";
      ref: { path: string };
      data?: Record<string, unknown>;
    }>
  ) => {
    for (const op of ops) {
      writes.push({
        path: op.ref.path,
        data: op.op === "delete" ? {} : (op.data ?? {}),
        kind: op.op === "set" ? "set" : "update",
      });
      if (op.op !== "delete") {
        docs.set(op.ref.path, {
          ...(docs.get(op.ref.path) ?? {}),
          ...(op.data ?? {}),
        });
      }
    }
    commits += 1;
    return "acked";
  },
}));

import {
  ALREADY_REMOVED_LEDGER_MESSAGE,
  NOT_REMOVED_LEDGER_MESSAGE,
  PAST_MONTH_LOCKED_MESSAGE,
  SPLIT_OWNED_LEDGER_MESSAGE,
  restoreExpense,
  restoreIncome,
  setExpenseAttachments,
  softDeleteExpense,
  softDeleteIncome,
  updateExpense,
  updateIncome,
} from "./mutateLedgerTransaction";

let writes: Write[] = [];
let commits = 0;

const EXPENSE = {
  amount: 5000,
  category: "Food",
  subcategory: "Groceries",
  date: "2026-09-01",
  month: "2026-09",
  accountId: "bank-1",
  note: "Lunch",
  tags: ["work"],
  tripId: "trip-1",
  smsFingerprint: "sms-abc",
};

const INCOME = {
  amount: 2000,
  source: "Salary",
  date: "2026-09-01",
  month: "2026-09",
  accountId: "bank-1",
  note: "Pay",
};

beforeEach(() => {
  docs.clear();
  writes = [];
  commits = 0;
  docs.set("users/u1/expenses/exp-1", { ...EXPENSE });
  docs.set("users/u1/incomes/inc-1", { ...INCOME });
  docs.set("users/u1/trips/trip-1", { spentAmount: 5000 });
});

describe("updateExpense", () => {
  it("writes the live row and an event in one commit", async () => {
    await updateExpense("u1", "exp-1", {
      amount: 500,
      category: "Food",
      subcategory: "Groceries",
      date: "2026-09-01",
      month: "2026-09",
      accountId: "bank-1",
      note: "Lunch",
      tags: ["work"],
    });

    expect(commits).toBe(1);
    const expenseWrite = writes.find(
      (write) => write.path === "users/u1/expenses/exp-1"
    );
    const eventWrite = writes.find((write) =>
      write.path.startsWith("users/u1/ledgerEvents/")
    );
    expect(expenseWrite?.data.amount).toBe(500);
    // SPENDLY-486: the edit no longer re-writes legacy SMS fields.
    expect(expenseWrite?.data).not.toHaveProperty("smsFingerprint");
    expect(eventWrite?.kind).toBe("set");
    expect(eventWrite?.data).toMatchObject({
      kind: "expense",
      docId: "exp-1",
      action: "update",
      actorUid: "u1",
      before: { amount: 5000, tripId: "trip-1" },
      after: { amount: 500, tripId: "trip-1" },
    });
  });

  it("increments trip spend by the amount delta", async () => {
    await updateExpense("u1", "exp-1", {
      amount: 500,
      category: "Food",
      subcategory: "Groceries",
      date: "2026-09-01",
      month: "2026-09",
      accountId: "bank-1",
      note: "Lunch",
      tags: [],
    });

    const tripWrite = writes.find(
      (write) => write.path === "users/u1/trips/trip-1"
    );
    expect(tripWrite?.data.spentAmount).toEqual({ __increment: -4500 });
  });

  it("leaves legacy SMS fields on the live document untouched", async () => {
    await updateExpense("u1", "exp-1", {
      amount: 5000,
      category: "Travel",
      subcategory: "Other",
      date: "2026-09-01",
      month: "2026-09",
      accountId: "bank-1",
      note: "Taxi",
      tags: [],
    });

    expect(docs.get("users/u1/expenses/exp-1")?.smsFingerprint).toBe("sms-abc");
    expect(docs.get("users/u1/expenses/exp-1")?.tripId).toBe("trip-1");
  });

  it("refuses a split-owned expense", async () => {
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, splitId: "split-1" });
    await expect(
      updateExpense("u1", "exp-1", {
        amount: 1,
        category: "Food",
        subcategory: "Other",
        date: "2026-09-01",
        month: "2026-09",
        accountId: "bank-1",
        note: "",
        tags: [],
      })
    ).rejects.toThrow(SPLIT_OWNED_LEDGER_MESSAGE);
    expect(commits).toBe(0);
  });

  it("throws when the id is missing", async () => {
    await expect(
      updateExpense("u1", "  ", {
        amount: 1,
        category: "Food",
        subcategory: "Other",
        date: "2026-09-01",
        month: "2026-09",
        accountId: null,
        note: "",
        tags: [],
      })
    ).rejects.toThrow("missing id");
  });
});

describe("expense attachments (SPENDLY-803)", () => {
  const PHOTO = {
    id: "a1",
    path: "users/u1/expenses/exp-1/a1/receipt.jpg",
    mimeType: "image/jpeg" as const,
    sizeBytes: 1000,
    width: 800,
    height: 600,
    uploadedAtMs: 1,
  };
  const EDIT = {
    amount: 500,
    category: "Food",
    subcategory: "Groceries",
    date: "2026-09-01",
    month: "2026-09",
    accountId: "bank-1",
    note: "Lunch",
    tags: ["work"],
  };
  const withoutAttachments = (list: Write[]) =>
    list.map((w) => {
      const { attachments: _drop, ...rest } = w.data;
      void _drop;
      return { ...w, data: rest };
    });

  it("an edit with photos writes exactly the same money ops as one without", async () => {
    await updateExpense("u1", "exp-1", EDIT);
    const plain = writes;
    docs.clear();
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE });
    docs.set("users/u1/trips/trip-1", { spentAmount: 5000 });
    writes = [];
    await updateExpense("u1", "exp-1", { ...EDIT, attachments: [PHOTO] });
    expect(withoutAttachments(writes)).toEqual(withoutAttachments(plain));
    const row = writes.find((w) => w.path === "users/u1/expenses/exp-1");
    expect(row?.data.attachments).toEqual([PHOTO]);
    const event = writes.find((w) => w.path.startsWith("users/u1/ledgerEvents/"));
    expect(JSON.stringify(event?.data)).not.toContain("attachments");
  });

  it("an edit without `attachments` leaves the stored photos alone", async () => {
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, attachments: [PHOTO] });
    await updateExpense("u1", "exp-1", EDIT);
    const row = writes.find((w) => w.path === "users/u1/expenses/exp-1");
    expect(row?.data).not.toHaveProperty("attachments");
    expect(docs.get("users/u1/expenses/exp-1")?.attachments).toEqual([PHOTO]);
  });

  it("dedupes a repeated photo id in an edit", async () => {
    await updateExpense("u1", "exp-1", { ...EDIT, attachments: [PHOTO, { ...PHOTO, sizeBytes: 5 }] });
    const row = writes.find((w) => w.path === "users/u1/expenses/exp-1");
    expect(row?.data.attachments).toEqual([PHOTO]);
  });

  it("setExpenseAttachments writes only the photo list and updatedAt", async () => {
    const { outcome } = await setExpenseAttachments("u1", "exp-1", [PHOTO, PHOTO]);
    expect(outcome).toBe("acked");
    expect(commits).toBe(1);
    expect(writes).toEqual([
      {
        path: "users/u1/expenses/exp-1",
        kind: "update",
        data: { attachments: [PHOTO], updatedAt: { __serverTimestamp: true } },
      },
    ]);
  });

  it("setExpenseAttachments refuses a missing or removed expense", async () => {
    await expect(setExpenseAttachments("u1", "nope", [PHOTO])).rejects.toThrow("Transaction not found");
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, deletedAt: "2026-09-02T00:00:00.000Z" });
    await expect(setExpenseAttachments("u1", "exp-1", [PHOTO])).rejects.toThrow(ALREADY_REMOVED_LEDGER_MESSAGE);
    expect(commits).toBe(0);
  });
});

describe("softDeleteExpense", () => {
  it("sets deletedAt instead of deleting the document", async () => {
    await softDeleteExpense("u1", "exp-1");

    expect(commits).toBe(1);
    const expenseWrite = writes.find(
      (write) => write.path === "users/u1/expenses/exp-1"
    );
    const eventWrite = writes.find((write) =>
      write.path.startsWith("users/u1/ledgerEvents/")
    );
    expect(expenseWrite?.kind).toBe("update");
    expect(typeof expenseWrite?.data.deletedAt).toBe("string");
    expect(expenseWrite?.data.deletedBy).toBe("u1");
    expect(eventWrite?.data).toMatchObject({
      action: "delete",
      after: null,
      before: { amount: 5000 },
    });
    expect(docs.has("users/u1/expenses/exp-1")).toBe(true);
  });

  it("increments trip spend by the negative amount", async () => {
    await softDeleteExpense("u1", "exp-1");
    const tripWrite = writes.find(
      (write) => write.path === "users/u1/trips/trip-1"
    );
    expect(tripWrite?.data.spentAmount).toEqual({ __increment: -5000 });
  });

  it("refuses a split-owned expense", async () => {
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, splitId: "split-1" });
    await expect(softDeleteExpense("u1", "exp-1")).rejects.toThrow(
      SPLIT_OWNED_LEDGER_MESSAGE
    );
    expect(commits).toBe(0);
  });

  it("refuses a row that is already removed", async () => {
    docs.set("users/u1/expenses/exp-1", {
      ...EXPENSE,
      deletedAt: "2026-09-17T00:00:00.000Z",
    });
    await expect(softDeleteExpense("u1", "exp-1")).rejects.toThrow(
      ALREADY_REMOVED_LEDGER_MESSAGE
    );
  });

  it("refuses a past-month delete when months are locked", async () => {
    docs.set("users/u1/expenses/exp-1", {
      ...EXPENSE,
      date: "2020-01-01",
      month: "2020-01",
    });
    await expect(
      softDeleteExpense("u1", "exp-1", {
        lockPastMonths: true,
        timezone: "UTC",
      })
    ).rejects.toThrow(PAST_MONTH_LOCKED_MESSAGE);
    expect(commits).toBe(0);
  });
});

describe("income mutations", () => {
  it("updates income with an event and no trip write", async () => {
    await updateIncome("u1", "inc-1", {
      amount: 2500,
      source: "Freelance",
      date: "2026-09-01",
      month: "2026-09",
      accountId: "bank-1",
      note: "Pay",
    });
    expect(commits).toBe(1);
    expect(
      writes.some((write) => write.path === "users/u1/trips/trip-1")
    ).toBe(false);
    const eventWrite = writes.find((write) =>
      write.path.startsWith("users/u1/ledgerEvents/")
    );
    expect(eventWrite?.data).toMatchObject({
      kind: "income",
      action: "update",
      before: { amount: 2000, source: "Salary" },
      after: { amount: 2500, source: "Freelance" },
    });
  });

  it("soft-deletes income", async () => {
    await softDeleteIncome("u1", "inc-1");
    const incomeWrite = writes.find(
      (write) => write.path === "users/u1/incomes/inc-1"
    );
    expect(typeof incomeWrite?.data.deletedAt).toBe("string");
  });
});

describe("restore (SPENDLY-110)", () => {
  /** Put a row into the soft-deleted state the restore path expects. */
  function markDeleted(path: string) {
    docs.set(path, {
      ...(docs.get(path) ?? {}),
      deletedAt: "2026-09-02T10:00:00.000Z",
      deletedBy: "u1",
      deletedReason: "Wrong account",
    });
  }

  it("clears the delete fields instead of recreating the row", async () => {
    markDeleted("users/u1/expenses/exp-1");
    await restoreExpense("u1", "exp-1");

    const rowWrite = writes.find(
      (write) => write.path === "users/u1/expenses/exp-1"
    );
    expect(rowWrite?.kind).toBe("update");
    expect(rowWrite?.data.deletedAt).toEqual({ __deleteField: true });
    expect(rowWrite?.data.deletedBy).toEqual({ __deleteField: true });
    expect(rowWrite?.data.deletedReason).toEqual({ __deleteField: true });
    // The original document is reused, so its id and anything referencing it
    // survive — nothing is re-created.
    expect(docs.has("users/u1/expenses/exp-1")).toBe(true);
  });

  it("writes the row and a restore event in one commit", async () => {
    markDeleted("users/u1/expenses/exp-1");
    await restoreExpense("u1", "exp-1", { reason: "Deleted by mistake" });

    expect(commits).toBe(1);
    const eventWrite = writes.find((write) =>
      write.path.startsWith("users/u1/ledgerEvents/")
    );
    expect(eventWrite?.data).toMatchObject({
      kind: "expense",
      docId: "exp-1",
      action: "restore",
      reason: "Deleted by mistake",
    });
  });

  it("records before and after as the same values", async () => {
    markDeleted("users/u1/expenses/exp-1");
    await restoreExpense("u1", "exp-1");

    const eventWrite = writes.find((write) =>
      write.path.startsWith("users/u1/ledgerEvents/")
    );
    const data = eventWrite?.data as { before: unknown; after: unknown };
    // A restore changes nothing about the row itself, so the snapshots match.
    expect(data.after).toEqual(data.before);
  });

  it("gives back the trip spend the delete took away", async () => {
    // Delete then restore must leave trip spend exactly where it started, or
    // every restored expense drifts the trip total.
    await softDeleteExpense("u1", "exp-1");
    const afterDelete = writes.find(
      (write) => write.path === "users/u1/trips/trip-1"
    );
    expect(afterDelete?.data.spentAmount).toEqual({ __increment: -5000 });

    writes = [];
    await restoreExpense("u1", "exp-1");
    const afterRestore = writes.find(
      (write) => write.path === "users/u1/trips/trip-1"
    );
    expect(afterRestore?.data.spentAmount).toEqual({ __increment: 5000 });
  });

  it("refuses a row that was never deleted", async () => {
    await expect(restoreExpense("u1", "exp-1")).rejects.toThrow(
      NOT_REMOVED_LEDGER_MESSAGE
    );
    expect(commits).toBe(0);
  });

  it("refuses a split-owned row", async () => {
    docs.set("users/u1/expenses/exp-1", {
      ...EXPENSE,
      splitId: "split-1",
      deletedAt: "2026-09-02T10:00:00.000Z",
    });
    await expect(restoreExpense("u1", "exp-1")).rejects.toThrow(
      SPLIT_OWNED_LEDGER_MESSAGE
    );
    expect(commits).toBe(0);
  });

  it("refuses to reopen a locked past month", async () => {
    docs.set("users/u1/expenses/exp-1", {
      ...EXPENSE,
      date: "2020-01-01",
      month: "2020-01",
      deletedAt: "2020-01-02T10:00:00.000Z",
    });
    await expect(
      restoreExpense("u1", "exp-1", {
        lockPastMonths: true,
        timezone: "UTC",
      })
    ).rejects.toThrow(PAST_MONTH_LOCKED_MESSAGE);
    expect(commits).toBe(0);
  });

  it("throws when the id is missing", async () => {
    await expect(restoreExpense("u1", "")).rejects.toThrow();
    expect(commits).toBe(0);
  });

  it("restores income without touching any trip", async () => {
    markDeleted("users/u1/incomes/inc-1");
    await restoreIncome("u1", "inc-1");

    const rowWrite = writes.find(
      (write) => write.path === "users/u1/incomes/inc-1"
    );
    expect(rowWrite?.data.deletedAt).toEqual({ __deleteField: true });
    expect(
      writes.some((write) => write.path.startsWith("users/u1/trips/"))
    ).toBe(false);

    const eventWrite = writes.find((write) =>
      write.path.startsWith("users/u1/ledgerEvents/")
    );
    expect(eventWrite?.data).toMatchObject({ kind: "income", action: "restore" });
  });

  it("round-trips a delete and restore back to a live row", async () => {
    await softDeleteExpense("u1", "exp-1", { reason: "Duplicate" });
    expect(typeof docs.get("users/u1/expenses/exp-1")?.deletedAt).toBe("string");

    await restoreExpense("u1", "exp-1");
    expect(docs.get("users/u1/expenses/exp-1")?.deletedAt).toEqual({
      __deleteField: true,
    });
    expect(commits).toBe(2);
  });
});

describe("balance baseline on journal writes (SPENDLY-602)", () => {
  const BANK = "users/u1/accounts/bank-1";

  function accountWrite() {
    return writes.find((write) => write.path === BANK);
  }

  function bankWithBaseline(balanceAsOfDate: string | null) {
    docs.set(BANK, {
      typeId: "bank-type",
      openingBalance: 10000,
      currentBalance: 10000,
      balanceInitialized: true,
      ...(balanceAsOfDate ? { balanceAsOfDate } : {}),
    });
  }

  const edit = (overrides: Partial<{ amount: number; date: string; accountId: string }>) =>
    updateExpense("u1", "exp-1", {
      amount: overrides.amount ?? 5000,
      category: "Food",
      subcategory: "Groceries",
      date: overrides.date ?? "2026-09-01",
      month: (overrides.date ?? "2026-09-01").slice(0, 7),
      accountId: overrides.accountId ?? "bank-1",
      note: "Lunch",
      tags: ["work"],
    });

  it("without a baseline an edit still moves the balance by the difference", async () => {
    bankWithBaseline(null);
    await edit({ amount: 500 });
    expect(accountWrite()?.data.currentBalance).toEqual({ __increment: 4500 });
  });

  it("editing a row dated before the baseline leaves the balance alone", async () => {
    bankWithBaseline("2026-09-10");
    await edit({ amount: 500 });
    expect(accountWrite()).toBeUndefined();
  });

  it("moving a row from before the baseline to after it applies only the new amount", async () => {
    bankWithBaseline("2026-09-10");
    await edit({ amount: 500, date: "2026-09-15" });
    expect(accountWrite()?.data.currentBalance).toEqual({ __increment: -500 });
  });

  it("moving a row from after the baseline to before it only reverses the old amount", async () => {
    bankWithBaseline("2026-09-10");
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, date: "2026-09-15" });
    await edit({ amount: 500, date: "2026-09-01" });
    expect(accountWrite()?.data.currentBalance).toEqual({ __increment: 5000 });
  });

  it("soft-deleting a pre-baseline row leaves the balance alone; a post-baseline one gives it back", async () => {
    bankWithBaseline("2026-09-10");
    await softDeleteExpense("u1", "exp-1");
    expect(accountWrite()).toBeUndefined();

    writes = [];
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, date: "2026-09-15" });
    await softDeleteExpense("u1", "exp-1");
    expect(accountWrite()?.data.currentBalance).toEqual({ __increment: 5000 });
  });

  it("restoring a pre-baseline row leaves the balance alone", async () => {
    bankWithBaseline("2026-09-10");
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, deletedAt: "2026-09-02T10:00:00.000Z", deletedBy: "u1" });
    await restoreExpense("u1", "exp-1");
    expect(accountWrite()).toBeUndefined();
  });

  it("income edits follow the same rule", async () => {
    bankWithBaseline("2026-09-10");
    await updateIncome("u1", "inc-1", {
      amount: 2500,
      source: "Salary",
      date: "2026-09-12",
      month: "2026-09",
      accountId: "bank-1",
      note: "Pay",
    });
    expect(accountWrite()?.data.currentBalance).toEqual({ __increment: 2500 });
  });

  it("credit-card outstanding still moves for any date", async () => {
    docs.set("users/u1/accountTypes/card-type", { name: "Credit Card" });
    docs.set("users/u1/accounts/card-1", {
      typeId: "card-type",
      currentOutstanding: 8000,
      balanceInitialized: true,
      balanceAsOfDate: "2026-09-10",
    });
    docs.set("users/u1/expenses/exp-1", { ...EXPENSE, accountId: "card-1" });
    await edit({ amount: 500, accountId: "card-1" });
    const cardWrite = writes.find((write) => write.path === "users/u1/accounts/card-1");
    expect(cardWrite?.data.currentOutstanding).toEqual({ __increment: -4500 });
  });
});
