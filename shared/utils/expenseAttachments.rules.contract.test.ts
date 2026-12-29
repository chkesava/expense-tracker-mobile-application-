import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  EXPENSE_ATTACHMENT_FILE,
  EXPENSE_ATTACHMENT_MAX,
  EXPENSE_ATTACHMENT_MAX_BYTES,
  expenseAttachmentMeta,
} from "./expenseAttachments";

/**
 * SPENDLY-803 — the TypeScript attachment shape and limits must match
 * `expenseAttachmentOk` / `expenseAttachmentsOk` in firestore.rules, or the
 * app would write metadata the rules refuse (or the rules would allow more).
 */

const rules = readFileSync("firestore.rules", "utf8");

function fnBody(name: string): string {
  const start = rules.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`missing rules function ${name}`);
  const end = rules.indexOf("\n      }\n", start);
  return rules.slice(start, end);
}

describe("expense attachment rules contract (SPENDLY-803)", () => {
  it("allows exactly the keys the app writes", () => {
    const body = fnBody("expenseAttachmentOk");
    const list = /a\.keys\(\)\.hasOnly\(\[([^\]]*)\]\)/.exec(body)?.[1] ?? "";
    const ruleKeys = list.split(",").map((k) => k.trim().replace(/'/g, "")).sort();
    const appKeys = Object.keys(expenseAttachmentMeta("a", "p", { sizeBytes: 1, width: 1, height: 1 }, 1)).sort();
    expect(ruleKeys).toEqual(appKeys);
    expect(body).toContain(`a.keys().hasAll([${list}])`);
  });

  it("limits and file name match", () => {
    const one = fnBody("expenseAttachmentOk");
    const all = fnBody("expenseAttachmentsOk");
    expect(one).toContain(`a.sizeBytes <= ${EXPENSE_ATTACHMENT_MAX_BYTES}`);
    expect(one).toContain(`'/receipt.jpg'`);
    expect(EXPENSE_ATTACHMENT_FILE).toBe("receipt.jpg");
    expect(one).toContain("a.mimeType == 'image/jpeg'");
    expect(all).toContain(`d.attachments.size() <= ${EXPENSE_ATTACHMENT_MAX}`);
    for (let i = 0; i < EXPENSE_ATTACHMENT_MAX; i++) {
      expect(all).toContain(`expenseAttachmentOk(expenseId, d.attachments[${i}])`);
    }
  });

  it("is enforced on expense create and update", () => {
    expect(rules).toMatch(
      /match \/expenses\/\{id\} \{\s*allow read, delete: if isOwner\(uid\);\s*allow create, update: if isOwner\(uid\) && personalMoneyWellFormed\(\)\s*&& expenseAttachmentsOk\(id\);/
    );
  });
});
