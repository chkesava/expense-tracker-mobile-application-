import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

/**
 * SPENDLY-801: the daily savings-interest job's `accountEntries` rows
 * (source: "interest_credit") are server-only and append-only -- the Admin
 * SDK bypasses rules to write them, and no client, including the owner, may
 * create, edit or delete one. Ordinary (non-interest) `accountEntries` writes
 * must keep working unaffected -- a regression guard on the shared rule block
 * this carve-out lives in (mirrors the pre-existing group_fund_* carve-out).
 */

const OWNER = "savings-interest-owner";
const OTHER = "savings-interest-other";
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "spendly-savings-interest-credits",
    firestore: {
      rules: readFileSync("firestore.rules", "utf8"),
      host: "127.0.0.1",
      port: Number(process.env.FIRESTORE_EMULATOR_PORT ?? 8080),
    },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "users", OWNER, "accountEntries", "interest_acc-1_2026-01-10"), {
      accountId: "acc-1",
      amount: 12.5,
      direction: "credit",
      date: "2026-01-10",
      source: "interest_credit",
      note: "Interest credit",
    });
  });
});

describe("accountEntries interest_credit rules", () => {
  it("owner can read an interest credit entry", async () => {
    const db = env.authenticatedContext(OWNER).firestore();
    await assertSucceeds(
      getDoc(doc(db, "users", OWNER, "accountEntries", "interest_acc-1_2026-01-10"))
    );
  });

  it("client cannot create an interest_credit entry", async () => {
    const owner = env.authenticatedContext(OWNER).firestore();
    await assertFails(
      setDoc(doc(owner, "users", OWNER, "accountEntries", "interest_acc-1_2026-01-11"), {
        accountId: "acc-1",
        amount: 999999,
        direction: "credit",
        date: "2026-01-11",
        source: "interest_credit",
      })
    );
  });

  it("client cannot update an interest_credit entry", async () => {
    const owner = env.authenticatedContext(OWNER).firestore();
    await assertFails(
      updateDoc(doc(owner, "users", OWNER, "accountEntries", "interest_acc-1_2026-01-10"), {
        amount: 999999,
      })
    );
    // Also denied even if the client tries to strip the source on the way out.
    await assertFails(
      setDoc(doc(owner, "users", OWNER, "accountEntries", "interest_acc-1_2026-01-10"), {
        accountId: "acc-1",
        amount: 1,
        direction: "credit",
        date: "2026-01-10",
      })
    );
  });

  it("client cannot delete an interest_credit entry", async () => {
    const owner = env.authenticatedContext(OWNER).firestore();
    await assertFails(
      deleteDoc(doc(owner, "users", OWNER, "accountEntries", "interest_acc-1_2026-01-10"))
    );
  });

  it("another user cannot read it", async () => {
    const other = env.authenticatedContext(OTHER).firestore();
    await assertFails(
      getDoc(doc(other, "users", OWNER, "accountEntries", "interest_acc-1_2026-01-10"))
    );
  });

  it("an ordinary (non-interest) accountEntries write still works", async () => {
    const owner = env.authenticatedContext(OWNER).firestore();
    await assertSucceeds(
      setDoc(doc(owner, "users", OWNER, "accountEntries", "manual-1"), {
        accountId: "acc-1",
        amount: 50,
        direction: "credit",
        date: "2026-01-12",
        note: "Found cash",
      })
    );
    await assertSucceeds(
      updateDoc(doc(owner, "users", OWNER, "accountEntries", "manual-1"), { amount: 60 })
    );
    await assertSucceeds(
      deleteDoc(doc(owner, "users", OWNER, "accountEntries", "manual-1"))
    );
  });
});
