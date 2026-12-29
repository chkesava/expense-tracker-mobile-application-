import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, type Firestore } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { ExpenseAttachment } from "../shared/types/expense";
import {
  EXPENSE_ATTACHMENT_MAX,
  expenseAttachmentMeta,
  expenseAttachmentPath,
} from "../shared/utils/expenseAttachments";

/**
 * SPENDLY-803 — receipt photo metadata on expenses (firestore.rules,
 * `expenseAttachmentsOk`). Entries are built by the real shared helpers, so
 * these prove the app's writes pass and forged ones fail.
 */

const PROJECT_ID = "spendly-expense-attachments";
const OWNER = "u-owner";
const OTHER = "u-other";
const EXPENSE_PATH = `users/${OWNER}/expenses/e1`;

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
});

const dbFor = (uid: string): Firestore =>
  env.authenticatedContext(uid).firestore() as unknown as Firestore;

const photo = (id: string, expenseId = "e1", uid = OWNER): ExpenseAttachment =>
  expenseAttachmentMeta(id, expenseAttachmentPath(uid, expenseId, id), { sizeBytes: 120_000, width: 1200, height: 1600 }, 1_700_000_000_000);

const EXPENSE = {
  amount: 250,
  category: "Food",
  subcategory: "Groceries",
  date: "2026-12-01",
  month: "2026-12",
  accountId: "bank-1",
  note: "Market",
  tags: [],
};

async function seedExpense(extra: Record<string, unknown> = {}) {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore() as unknown as Firestore, EXPENSE_PATH), { ...EXPENSE, ...extra });
  });
}

describe("expense attachments (SPENDLY-803)", () => {
  it("still allows an expense with no attachments (unchanged behaviour)", async () => {
    await assertSucceeds(setDoc(doc(dbFor(OWNER), EXPENSE_PATH), EXPENSE));
  });

  it("lets the owner create an expense with photos and replace the list", async () => {
    await assertSucceeds(setDoc(doc(dbFor(OWNER), EXPENSE_PATH), { ...EXPENSE, attachments: [photo("a1")] }));
    await assertSucceeds(updateDoc(doc(dbFor(OWNER), EXPENSE_PATH), { attachments: [photo("a1"), photo("a2")] }));
    const snap = await assertSucceeds(getDoc(doc(dbFor(OWNER), EXPENSE_PATH)));
    expect((snap.data() as { attachments: ExpenseAttachment[] }).attachments).toHaveLength(2);
  });

  it("lets the owner clear every photo", async () => {
    await seedExpense({ attachments: [photo("a1")] });
    await assertSucceeds(updateDoc(doc(dbFor(OWNER), EXPENSE_PATH), { attachments: [] }));
  });

  it(`allows ${EXPENSE_ATTACHMENT_MAX} photos and refuses more`, async () => {
    await seedExpense();
    const five = Array.from({ length: EXPENSE_ATTACHMENT_MAX }, (_, i) => photo(`a${i}`));
    await assertSucceeds(updateDoc(doc(dbFor(OWNER), EXPENSE_PATH), { attachments: five }));
    await assertFails(updateDoc(doc(dbFor(OWNER), EXPENSE_PATH), { attachments: [...five, photo("a9")] }));
  });

  it("refuses a path that isn't this user's photo for this expense", async () => {
    await seedExpense();
    const ref = doc(dbFor(OWNER), EXPENSE_PATH);
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), path: expenseAttachmentPath(OTHER, "e1", "a1") }] }));
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), path: expenseAttachmentPath(OWNER, "e2", "a1") }] }));
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), path: expenseAttachmentPath(OWNER, "e1", "zz") }] }));
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), path: `users/${OWNER}/accounts/x/a1/receipt.jpg` }] }));
  });

  it("checks every slot, not just the first", async () => {
    await seedExpense();
    const bad = { ...photo("a3"), path: expenseAttachmentPath(OTHER, "e1", "a3") };
    await assertFails(
      updateDoc(doc(dbFor(OWNER), EXPENSE_PATH), { attachments: [photo("a1"), photo("a2"), photo("a4"), photo("a5"), bad] })
    );
  });

  it("refuses malformed entries", async () => {
    await seedExpense();
    const ref = doc(dbFor(OWNER), EXPENSE_PATH);
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), mimeType: "application/pdf" }] }));
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), sizeBytes: 10 * 1024 * 1024 + 1 }] }));
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), sizeBytes: 0 }] }));
    await assertFails(updateDoc(ref, { attachments: [{ ...photo("a1"), extra: true }] }));
    const { width: _w, ...noWidth } = photo("a1");
    void _w;
    await assertFails(updateDoc(ref, { attachments: [noWidth] }));
    await assertFails(updateDoc(ref, { attachments: "users/u-owner/expenses/e1/a1/receipt.jpg" }));
  });

  it("keeps other users out entirely", async () => {
    await seedExpense({ attachments: [photo("a1")] });
    await assertFails(getDoc(doc(dbFor(OTHER), EXPENSE_PATH)));
    await assertFails(updateDoc(doc(dbFor(OTHER), EXPENSE_PATH), { attachments: [] }));
  });
});
