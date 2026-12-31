/**
 * One-shot pending "Share to Spendly" payload (SPENDLY-805).
 *
 * Captured as soon as the share receiver hands us content (cold
 * `getInitialShare()` or the warm `onShare` listener) and consumed once the
 * Spendly shell is ready: after auth, splash and PrivacyLock. Route restoration
 * reads `hasPendingShareImport()` so a saved screen cannot override the review
 * screen the share is heading to.
 *
 * The payload itself is kept by id until it is replaced or cleared, so the
 * review screen can read it after navigation without putting the receipt text
 * in the URL.
 */

import type { SharedContent } from "@/modules/share-receiver";

export type ShareLaunch = "cold" | "warm";

export type PendingShareImport = {
  content: SharedContent;
  launch: ShareLaunch;
};

type Listener = () => void;

let pending: PendingShareImport | null = null;
/** True between the synchronous "a share launched us" check and its async payload. */
let expectingInitial = false;
const remembered = new Map<string, SharedContent>();
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // One subscriber must not block the rest.
    }
  });
}

/** Sync hint from the native side: the payload is still being copied. */
export function expectInitialShareImport(): void {
  expectingInitial = true;
}

/** The async capture finished (with or without a payload). */
export function settleInitialShareImport(): void {
  expectingInitial = false;
}

export function hasPendingShareImport(): boolean {
  return pending !== null || expectingInitial;
}

export function peekPendingShareImport(): PendingShareImport | null {
  return pending;
}

export function setPendingShareImport(next: PendingShareImport): void {
  pending = next;
  expectingInitial = false;
  remembered.clear();
  remembered.set(next.content.id, next.content);
  emit();
}

/** Consume the pending share so a repeated apply cannot route twice. */
export function takePendingShareImport(): PendingShareImport | null {
  const current = pending;
  pending = null;
  if (current) emit();
  return current;
}

/** The payload for a review screen opened with `?shareId=`. */
export function getShareImport(id: string | undefined): SharedContent | null {
  if (!id) return null;
  return remembered.get(id) ?? null;
}

/** Drop a payload once it was saved or dismissed. */
export function forgetShareImport(id: string): void {
  remembered.delete(id);
}

export function subscribePendingShareImport(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetPendingShareImportForTests(): void {
  pending = null;
  expectingInitial = false;
  remembered.clear();
  listeners.clear();
}
