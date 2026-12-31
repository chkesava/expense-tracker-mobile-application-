/**
 * SPENDLY-809: remembers which Spendly account the user picked for a
 * receipt's "Debited from" hint ("slice XXXX5365" → Slice Savings), so the
 * next receipt from the same source pre-selects it.
 *
 * A per-device preference (like the recent-category list), not ledger data:
 * it never changes a saved transaction and is safe to lose. Keyed by uid so
 * accounts of one user never pre-select for another on a shared device.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY_PREFIX = "spendly_upi_account_hints_v1:";
const MAX_ENTRIES = 50;

export type UpiAccountHintMap = Record<string, string>;

export async function loadUpiAccountHints(uid: string): Promise<UpiAccountHintMap> {
  const raw = await AsyncStorage.getItem(KEY_PREFIX + uid).catch(() => null);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as UpiAccountHintMap) : {};
  } catch {
    return {};
  }
}

export async function rememberUpiAccountHint(uid: string, hintKey: string, accountId: string): Promise<UpiAccountHintMap> {
  const current = await loadUpiAccountHints(uid);
  const next: UpiAccountHintMap = { ...current, [hintKey]: accountId };
  const keys = Object.keys(next);
  if (keys.length > MAX_ENTRIES) {
    for (const key of keys.slice(0, keys.length - MAX_ENTRIES)) delete next[key];
  }
  await AsyncStorage.setItem(KEY_PREFIX + uid, JSON.stringify(next)).catch(() => undefined);
  return next;
}
