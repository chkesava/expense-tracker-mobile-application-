import { NativeModule, requireNativeModule } from "expo";

import type { SharedContent, ShareListener, ShareSubscription } from "./ShareReceiver.types";

type ShareReceiverEvents = {
  onShare(content: SharedContent): void;
};

declare class ShareReceiverNativeModule extends NativeModule<ShareReceiverEvents> {
  hasPendingShare(): boolean;
  getInitialShare(): Promise<SharedContent | null>;
  clearSharedFiles(): Promise<boolean>;
}

// Android-only module (expo-module.config.json). On iOS the native module is
// absent and `requireNativeModule` throws; sharing is then simply unavailable.
let nativeModule: ShareReceiverNativeModule | null = null;
try {
  nativeModule = requireNativeModule<ShareReceiverNativeModule>("ShareReceiver");
} catch {
  nativeModule = null;
}

export function isShareReceiverAvailable(): boolean {
  return nativeModule !== null;
}

/** Synchronous: true while an unconsumed share intent is waiting. */
export function hasPendingShareSync(): boolean {
  try {
    return nativeModule?.hasPendingShare() ?? false;
  } catch {
    return false;
  }
}

/** The share that launched (or re-launched) the app, delivered once. */
export async function getInitialShare(): Promise<SharedContent | null> {
  if (!nativeModule) return null;
  return nativeModule.getInitialShare();
}

/** Shares arriving while the app is already running. */
export function addShareListener(listener: ShareListener): ShareSubscription {
  if (!nativeModule) return { remove: () => undefined };
  const subscription = nativeModule.addListener("onShare", listener);
  return { remove: () => subscription.remove() };
}

/** Removes every file the module copied into the cache. */
export async function clearSharedFiles(): Promise<void> {
  if (!nativeModule) return;
  await nativeModule.clearSharedFiles();
}
