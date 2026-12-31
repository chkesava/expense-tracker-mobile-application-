/**
 * SPENDLY-809: a shared screenshot that could not be scanned (offline, or
 * the app was closed before Save) survives a restart. The files already sit
 * in the app cache (modules/share-receiver); this remembers which share they
 * belong to. Text shares are kept too, so an import never gets lost between
 * the Sharesheet and Save.
 *
 * Cleared when the import is saved or dismissed, and ignored after a day.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

import type { SharedContent } from "@/modules/share-receiver";

const KEY = "spendly_pending_share_import_v1";
export const PENDING_SHARE_IMPORT_TTL_MS = 24 * 60 * 60 * 1000;

type Stored = { content: SharedContent; savedAtMs: number };

export async function persistPendingShareImport(content: SharedContent): Promise<void> {
  const stored: Stored = { content, savedAtMs: Date.now() };
  await AsyncStorage.setItem(KEY, JSON.stringify(stored)).catch(() => undefined);
}

export async function loadPersistedShareImport(now = Date.now()): Promise<SharedContent | null> {
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!raw) return null;
  try {
    const stored = JSON.parse(raw) as Stored;
    if (!stored?.content?.id || typeof stored.savedAtMs !== "number") return null;
    if (now - stored.savedAtMs > PENDING_SHARE_IMPORT_TTL_MS) {
      await clearPersistedShareImport();
      return null;
    }
    return stored.content;
  } catch {
    return null;
  }
}

export async function clearPersistedShareImport(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
}
