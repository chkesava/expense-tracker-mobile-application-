import { describe, expect, it } from "vitest";

import type { Expense, ExpenseAttachment } from "../types/expense";
import {
  EXPENSE_ATTACHMENT_MAX,
  collectExpensePhotos,
  expenseAttachmentMeta,
  expenseAttachmentPath,
  isOwnExpenseAttachmentPath,
  mergeExpenseAttachments,
  normalizeExpenseAttachments,
  planExpenseAttachmentSave,
  remainingAttachmentSlots,
  safeAttachmentId,
} from "./expenseAttachments";

const att = (id: string, over: Partial<ExpenseAttachment> = {}): ExpenseAttachment => ({
  id,
  path: `users/u1/expenses/e1/${id}/receipt.jpg`,
  mimeType: "image/jpeg",
  sizeBytes: 1000,
  width: 800,
  height: 600,
  uploadedAtMs: 1,
  ...over,
});

describe("expenseAttachmentPath", () => {
  it("builds the per-expense, per-photo path", () => {
    expect(expenseAttachmentPath("u1", "e1", "a1")).toBe("users/u1/expenses/e1/a1/receipt.jpg");
  });

  it("refuses unsafe segments", () => {
    expect(() => expenseAttachmentPath("u1", "../x", "a1")).toThrow();
    expect(() => expenseAttachmentPath("u1", "e1", "a/b")).toThrow();
    expect(() => expenseAttachmentPath("", "e1", "a1")).toThrow();
  });

  it("is stable for the same photo id, so a retry overwrites the same object", () => {
    expect(expenseAttachmentPath("u1", "e1", "a1")).toBe(expenseAttachmentPath("u1", "e1", "a1"));
  });
});

describe("isOwnExpenseAttachmentPath", () => {
  it("accepts this user's photo for this expense only", () => {
    expect(isOwnExpenseAttachmentPath("users/u1/expenses/e1/a1/receipt.jpg", "u1", "e1")).toBe(true);
    expect(isOwnExpenseAttachmentPath("users/u2/expenses/e1/a1/receipt.jpg", "u1", "e1")).toBe(false);
    expect(isOwnExpenseAttachmentPath("users/u1/expenses/e2/a1/receipt.jpg", "u1", "e1")).toBe(false);
    expect(isOwnExpenseAttachmentPath("users/u1/expenses/e1/a1/x/receipt.jpg", "u1", "e1")).toBe(false);
    expect(isOwnExpenseAttachmentPath("users/u1/goals/e1/a1/receipt.jpg", "u1", "e1")).toBe(false);
  });
});

describe("safeAttachmentId", () => {
  it("strips characters a path segment can't hold", () => {
    expect(safeAttachmentId("ab-12_cd.ef/gh")).toBe("ab-12_cdefgh");
    expect(safeAttachmentId("...", () => "fallback")).toBe("fallback");
  });
});

describe("expenseAttachmentMeta", () => {
  it("records the prepared JPEG", () => {
    expect(expenseAttachmentMeta("a1", "p", { sizeBytes: 5, width: 10, height: 20 }, 99)).toEqual({
      id: "a1",
      path: "p",
      mimeType: "image/jpeg",
      sizeBytes: 5,
      width: 10,
      height: 20,
      uploadedAtMs: 99,
    });
  });
});

describe("mergeExpenseAttachments", () => {
  it("dedupes by id, keeping the first", () => {
    const merged = mergeExpenseAttachments([att("a1")], [att("a1", { sizeBytes: 2 }), att("a2")]);
    expect(merged.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(merged[0].sizeBytes).toBe(1000);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 8 }, (_, i) => att(`a${i}`));
    expect(mergeExpenseAttachments(many, [])).toHaveLength(EXPENSE_ATTACHMENT_MAX);
  });
});

describe("normalizeExpenseAttachments", () => {
  it("returns [] for anything that isn't a list", () => {
    expect(normalizeExpenseAttachments(undefined)).toEqual([]);
    expect(normalizeExpenseAttachments(null)).toEqual([]);
    expect(normalizeExpenseAttachments({ a: 1 })).toEqual([]);
  });

  it("drops malformed entries and duplicates", () => {
    const out = normalizeExpenseAttachments([
      att("a1"),
      att("a1"),
      { ...att("a2"), mimeType: "application/pdf" },
      { ...att("a3"), sizeBytes: 0 },
      { ...att("a4"), width: 1.5 },
      "junk",
      att("a5"),
    ]);
    expect(out.map((a) => a.id)).toEqual(["a1", "a5"]);
  });
});

describe("planExpenseAttachmentSave", () => {
  it("keeps unremoved saved photos, appends uploads, deletes removed objects", () => {
    const plan = planExpenseAttachmentSave({
      saved: [att("a1"), att("a2")],
      removedIds: ["a1"],
      uploaded: [att("n1")],
    });
    expect(plan.next.map((a) => a.id)).toEqual(["a2", "n1"]);
    expect(plan.deletePaths).toEqual(["users/u1/expenses/e1/a1/receipt.jpg"]);
  });

  it("changes nothing when nothing changed", () => {
    const plan = planExpenseAttachmentSave({ saved: [att("a1")], removedIds: [], uploaded: [] });
    expect(plan.next.map((a) => a.id)).toEqual(["a1"]);
    expect(plan.deletePaths).toEqual([]);
  });

  it("can clear every photo", () => {
    const plan = planExpenseAttachmentSave({ saved: [att("a1")], removedIds: ["a1"], uploaded: [] });
    expect(plan.next).toEqual([]);
    expect(plan.deletePaths).toHaveLength(1);
  });
});

describe("remainingAttachmentSlots", () => {
  it("counts kept photos and drafts against the cap", () => {
    expect(remainingAttachmentSlots(0, 0)).toBe(5);
    expect(remainingAttachmentSlots(3, 2)).toBe(0);
    expect(remainingAttachmentSlots(4, 3)).toBe(0);
  });
});

describe("collectExpensePhotos", () => {
  const exp = (id: string, date: string, attachments: unknown, extra: Partial<Expense> = {}): Expense =>
    ({ id, amount: 100, category: "Food", note: "", date, month: date.slice(0, 7), createdAt: null, attachments, ...extra }) as Expense;

  it("lists every photo, newest expense first, keeping each expense's photo order", () => {
    const items = collectExpensePhotos([
      exp("e1", "2026-11-02", [att("a1"), att("a2")]),
      exp("e2", "2026-12-05", [att("b1")], { note: "Dinner" }),
      exp("e3", "2026-12-01", undefined),
    ]);
    expect(items.map((i) => `${i.expenseId}/${i.attachment.id}`)).toEqual(["e2/b1", "e1/a1", "e1/a2"]);
    expect(items[0]).toMatchObject({ label: "Dinner", amount: 100, month: "2026-12" });
    expect(items[1].label).toBe("Food");
  });

  it("leaves out removed expenses and malformed photos", () => {
    const items = collectExpensePhotos([
      exp("e1", "2026-12-01", [att("a1")], { deletedAt: "2026-12-02T00:00:00.000Z" }),
      exp("e2", "2026-12-01", [{ junk: true }, att("b1")]),
    ]);
    expect(items.map((i) => i.attachment.id)).toEqual(["b1"]);
  });
});
