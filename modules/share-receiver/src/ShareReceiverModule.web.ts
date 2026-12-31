import type { SharedContent, ShareListener, ShareSubscription } from "./ShareReceiver.types";

export function isShareReceiverAvailable(): boolean {
  return false;
}

export function hasPendingShareSync(): boolean {
  return false;
}

export async function getInitialShare(): Promise<SharedContent | null> {
  return null;
}

export function addShareListener(_listener: ShareListener): ShareSubscription {
  return { remove: () => undefined };
}

export async function clearSharedFiles(): Promise<void> {
  return;
}
