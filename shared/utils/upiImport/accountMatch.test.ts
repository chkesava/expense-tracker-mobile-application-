import { describe, expect, it } from "vitest";

import { matchAccountForHint, parseAccountHint, type MatchableAccount } from "./accountMatch";

const accounts: MatchableAccount[] = [
  { id: "hdfc", name: "HDFC Savings", last4: "1234", institutionName: "HDFC Bank", kind: "bank" },
  { id: "slice-sav", name: "Slice Savings", institutionName: "slice", institutionId: "slice", kind: "bank" },
  { id: "slice-cc", name: "Slice Credit Card", institutionName: "slice", institutionId: "slice", kind: "credit" },
  { id: "icici", name: "ICICI Salary 5678", kind: "bank" },
  { id: "cash", name: "Cash", kind: "cash" },
];

describe("parseAccountHint", () => {
  it("reads the bank words, the masked last four and the product", () => {
    expect(parseAccountHint("slice XXXX5365")).toEqual({ tokens: ["slice"], last4: "5365", kind: null, key: "slice|5365" });
    expect(parseAccountHint("HDFC Bank ****1234")).toMatchObject({ tokens: ["hdfc"], last4: "1234", kind: "bank" });
    expect(parseAccountHint("HDFC Credit Card ending 9876")).toMatchObject({ tokens: ["hdfc"], last4: "9876", kind: "credit" });
    expect(parseAccountHint("Debited from slice savings")).toMatchObject({ tokens: ["slice"], last4: null, kind: "bank" });
    expect(parseAccountHint("")).toBeNull();
    expect(parseAccountHint("****")).toBeNull();
  });

  it("does not mistake a long id for a last-four", () => {
    expect(parseAccountHint("UTR 187511798467")?.last4 ?? null).toBeNull();
  });
});

describe("matchAccountForHint", () => {
  it("the user's PhonePe case: 'slice XXXX5365' with a slice savings and a slice credit card asks, savings first", () => {
    const r = matchAccountForHint("slice XXXX5365", accounts);
    expect(r.needsUserChoice).toBe(true);
    expect(r.accountId).toBeNull();
    expect(r.candidates.map((c) => c.id)).toEqual(["slice-sav", "slice-cc"]);
    expect(r.candidates[0].reasons).toContain("same bank");
  });

  it("picks the savings account outright when the hint says savings, and the card when it says credit", () => {
    expect(matchAccountForHint("Debited from slice savings account", accounts)).toMatchObject({ accountId: "slice-sav", needsUserChoice: false });
    expect(matchAccountForHint("slice credit card XXXX5365", accounts)).toMatchObject({ accountId: "slice-cc", needsUserChoice: false });
  });

  it("the last four digits decide between accounts of the same bank once stored", () => {
    const withLast4 = accounts.map((a) => (a.id === "slice-sav" ? { ...a, last4: "5365" } : a.id === "slice-cc" ? { ...a, last4: "9001" } : a));
    expect(matchAccountForHint("slice XXXX5365", withLast4)).toMatchObject({ accountId: "slice-sav", needsUserChoice: false });
    expect(matchAccountForHint("slice XXXX9001", withLast4)).toMatchObject({ accountId: "slice-cc", needsUserChoice: false });
  });

  it("matches by last four in the account name and by bank name with a typo", () => {
    expect(matchAccountForHint("ICICI Bank - 5678", accounts)).toMatchObject({ accountId: "icici", needsUserChoice: false });
    expect(matchAccountForHint("HDFCC Bank ****1234", accounts)).toMatchObject({ accountId: "hdfc", needsUserChoice: false });
  });

  it("a remembered choice wins", () => {
    const r = matchAccountForHint("slice XXXX5365", accounts, { "slice|5365": "slice-sav" });
    expect(r).toMatchObject({ accountId: "slice-sav", needsUserChoice: false });
    expect(r.candidates[0].reasons).toContain("you chose this before");
  });

  it("an unknown bank asks the user with no pre-selection", () => {
    const r = matchAccountForHint("Axis Bank ****9999", accounts);
    expect(r.accountId).toBeNull();
    expect(r.needsUserChoice).toBe(true);
    expect(r.candidates).toEqual([]);
  });

  it("no hint: asks only when there is more than one account", () => {
    expect(matchAccountForHint(null, accounts).needsUserChoice).toBe(true);
    expect(matchAccountForHint(null, [accounts[0]]).needsUserChoice).toBe(false);
  });
});

describe("last four that match no account", () => {
  it("still lists the same-bank savings account first, but asks", () => {
    const demo: MatchableAccount[] = [
      { id: "hdfc-sav", name: "HDFC Savings", last4: "4821", kind: "bank" },
      { id: "hdfc-cc", name: "HDFC Regalia Credit Card", last4: "9034", kind: "credit" },
      { id: "icici", name: "ICICI Salary Account", last4: "5521", kind: "bank" },
    ];
    const r = matchAccountForHint("HDFC Bank ****1234", demo);
    expect(r.needsUserChoice).toBe(true);
    expect(r.accountId).toBeNull();
    expect(r.candidates.map((c) => c.id)).toEqual(["hdfc-sav"]);
  });
});
