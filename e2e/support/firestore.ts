/**
 * Read-only access to the Firebase **emulator's** Firestore through its REST
 * API, so a spec can assert what the app actually wrote (the loan document,
 * the fund's totals, an event's fields, an account's stored balance) instead
 * of trusting the screen alone.
 *
 * `Authorization: Bearer owner` is the emulator's own bypass token; it does
 * not exist in production, and this module refuses any host that isn't local,
 * so it can never be pointed at the real project by accident.
 */

const DEMO_PROJECT_ID = "demo-spendly";
export const DEMO_UID = "demo-spendly-user";
export const DEMO_EMAIL = "demo@spendly.test";
export const DEMO_PASSWORD = "spendly-demo";

const host = process.env.E2E_FIRESTORE_HOST ?? "127.0.0.1:8080";
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) {
  throw new Error(`E2E_FIRESTORE_HOST must be a local emulator, got "${host}"`);
}

const ROOT = `http://${host}/v1/projects/${DEMO_PROJECT_ID}/databases/(default)/documents`;

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { mapValue: { fields?: Record<string, FirestoreValue> } }
  | { arrayValue: { values?: FirestoreValue[] } };

export type PlainDoc = { id: string; path: string; data: Record<string, unknown> };

function decode(value: FirestoreValue): unknown {
  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("nullValue" in value) return null;
  if ("timestampValue" in value) return value.timestampValue;
  if ("mapValue" in value) return decodeFields(value.mapValue.fields ?? {});
  if ("arrayValue" in value) return (value.arrayValue.values ?? []).map(decode);
  return value;
}

function decodeFields(fields: Record<string, FirestoreValue>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)]));
}

function toPlain(doc: { name: string; fields?: Record<string, FirestoreValue> }): PlainDoc {
  const path = doc.name.slice(doc.name.indexOf("/documents/") + "/documents/".length);
  return { id: path.slice(path.lastIndexOf("/") + 1), path, data: decodeFields(doc.fields ?? {}) };
}

async function rest(pathAndQuery: string): Promise<unknown> {
  const res = await fetch(`${ROOT}/${pathAndQuery}`, { headers: { Authorization: "Bearer owner" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Emulator REST ${res.status} for ${pathAndQuery}: ${await res.text()}`);
  return res.json();
}

/** One document under the demo user, or null. `path` is relative to users/{uid}. */
export async function getUserDoc(path: string): Promise<PlainDoc | null> {
  const doc = (await rest(`users/${DEMO_UID}/${path}`)) as { name: string; fields?: Record<string, FirestoreValue> } | null;
  return doc ? toPlain(doc) : null;
}

/** Every document of one of the demo user's collections (small collections only; pages through). */
export async function listUserCollection(collection: string): Promise<PlainDoc[]> {
  const out: PlainDoc[] = [];
  let pageToken: string | undefined;
  do {
    const page = (await rest(`users/${DEMO_UID}/${collection}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ""}`)) as {
      documents?: { name: string; fields?: Record<string, FirestoreValue> }[];
      nextPageToken?: string;
    } | null;
    for (const doc of page?.documents ?? []) out.push(toPlain(doc));
    pageToken = page?.nextPageToken;
  } while (pageToken);
  return out;
}

/** The fund whose `name` matches (the app mints the id, so the name is how a spec finds it). */
export async function findFundByName(name: string): Promise<PlainDoc | null> {
  const funds = await listUserCollection("groupFunds");
  return funds.find((f) => f.data.name === name) ?? null;
}

export async function getFund(fundId: string): Promise<Record<string, any>> {
  const doc = await getUserDoc(`groupFunds/${fundId}`);
  if (!doc) throw new Error(`groupFunds/${fundId} not found`);
  return doc.data;
}

export async function getLoan(loanId: string): Promise<Record<string, any>> {
  const doc = await getUserDoc(`groupFundLoans/${loanId}`);
  if (!doc) throw new Error(`groupFundLoans/${loanId} not found`);
  return doc.data;
}

/** All `groupFundEvents` of one fund, oldest first by `createdAtMs` when present. */
export async function fundEvents(fundId: string): Promise<Record<string, any>[]> {
  const events = await listUserCollection("groupFundEvents");
  return events
    .map((e): Record<string, any> => ({ ...e.data, id: e.id }))
    .filter((e) => e.fundId === fundId)
    .sort((a, b) => Number(a.createdAtMs ?? 0) - Number(b.createdAtMs ?? 0));
}

export async function accountBalance(accountId: string): Promise<number> {
  const doc = await getUserDoc(`accounts/${accountId}`);
  if (!doc) throw new Error(`accounts/${accountId} not found`);
  const balance = doc.data.currentBalance;
  if (typeof balance !== "number") throw new Error(`accounts/${accountId} has no stored currentBalance`);
  return balance;
}

/** Every account's stored balance / outstanding, keyed by id, to prove a flow moved none (or exactly one). */
export async function allAccountBalances(): Promise<Record<string, number | null>> {
  const accounts = await listUserCollection("accounts");
  return Object.fromEntries(
    accounts.map((a) => {
      const v = typeof a.data.currentBalance === "number" ? a.data.currentBalance : typeof a.data.currentOutstanding === "number" ? a.data.currentOutstanding : null;
      return [a.id, v];
    })
  );
}

export async function accountEntriesFor(eventIds: readonly string[]): Promise<Record<string, any>[]> {
  if (eventIds.length === 0) return [];
  const all = await listUserCollection("accountEntries");
  return all.filter((e) => eventIds.includes(e.id)).map((e) => ({ id: e.id, ...e.data }));
}

/** Poll until `probe` returns a non-undefined value (the outbox commits asynchronously). */
export async function waitForDoc<T>(probe: () => Promise<T | undefined>, label: string, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value !== undefined) return value;
    } catch (error) {
      last = error;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${String(last)}` : ""}`);
}

/** The first event of the fund matching `predicate`, polling until the outbox has landed it. */
export async function awaitEvent(fundId: string, predicate: (e: Record<string, any>) => boolean, label: string): Promise<Record<string, any>> {
  return waitForDoc(async () => (await fundEvents(fundId)).find(predicate), label);
}

/** The loan document once `predicate` holds (a status change, a new allocation, moved totals). */
export async function awaitLoan(loanId: string, predicate: (loan: Record<string, any>) => boolean, label: string): Promise<Record<string, any>> {
  return waitForDoc(async () => {
    const loan = await getLoan(loanId);
    return predicate(loan) ? loan : undefined;
  }, label);
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
