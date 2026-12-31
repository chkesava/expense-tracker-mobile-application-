/**
 * SPENDLY-805: routes a "Share to Spendly" payload to the review screen once
 * the shell is ready. Mirrors useAppShortcutHandler: capture early (so route
 * restoration yields), apply late (after auth and the privacy lock).
 *
 * Android only. The native module is absent elsewhere and every call is a
 * no-op, so iOS and web pay nothing for this hook.
 */

import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";

import { ACTIVE_PRODUCT } from "@/lib/activeProduct";
import { logWarning } from "@/lib/errors";
import {
  expectInitialShareImport,
  hasPendingShareImport,
  peekPendingShareImport,
  setPendingShareImport,
  settleInitialShareImport,
  subscribePendingShareImport,
  takePendingShareImport,
} from "@/lib/pendingShareImport";
import { privacySession } from "@/lib/privacySession";
import { shareImportHref, shouldHandleShareImports } from "@/lib/shareImportRoute";
import { loadPersistedShareImport, persistPendingShareImport } from "@/lib/pendingShareImportStorage";
import { addShareListener, getInitialShare, hasPendingShareSync } from "@/modules/share-receiver";
import { useAuth } from "@/providers/AuthProvider";
import { usePrivacyPin } from "@/providers/PrivacyPinProvider";

let capturedInitial = false;

function canApply(pinReady: boolean, hasRealPin: boolean): boolean {
  if (!pinReady) return false;
  if (!hasRealPin) return true;
  return privacySession.isUnlocked();
}

function captureInitialShareOnce() {
  if (capturedInitial) return;
  capturedInitial = true;
  if (!shouldHandleShareImports(ACTIVE_PRODUCT, Platform.OS)) return;
  // Sync flag first, so route restoration (async) sees the pending share.
  if (!hasPendingShareSync()) {
    // SPENDLY-809: an import that was shared but never saved (offline OCR,
    // app closed) comes back once, so the receipt is not lost.
    void loadPersistedShareImport()
      .then((content) => {
        if (content) setPendingShareImport({ content, launch: "cold" });
      })
      .catch((error) => logWarning("shareImport.restorePersisted", error));
    return;
  }
  expectInitialShareImport();
  getInitialShare()
    .then((content) => {
      if (content) {
        void persistPendingShareImport(content);
        setPendingShareImport({ content, launch: "cold" });
      } else {
        settleInitialShareImport();
      }
    })
    .catch((error) => {
      settleInitialShareImport();
      logWarning("shareImport.captureInitial", error);
    });
}

export function useShareImportHandler() {
  captureInitialShareOnce();

  const router = useRouter();
  const { user } = useAuth();
  const { ready: pinReady, hasRealPin } = usePrivacyPin();
  const applyingRef = useRef(false);

  useEffect(() => {
    if (!shouldHandleShareImports(ACTIVE_PRODUCT, Platform.OS)) return;
    const subscription = addShareListener((content) => {
      void persistPendingShareImport(content);
      setPendingShareImport({ content, launch: "warm" });
    });
    return () => {
      try {
        subscription.remove();
      } catch (error) {
        logWarning("shareImport.unlisten", error);
      }
    };
  }, []);

  useEffect(() => {
    const apply = () => {
      if (applyingRef.current) return;
      if (!user?.uid) return;
      if (!canApply(pinReady, hasRealPin)) return;
      if (!hasPendingShareImport()) return;
      if (!peekPendingShareImport()) return;

      applyingRef.current = true;
      const taken = takePendingShareImport();
      applyingRef.current = false;
      if (!taken) return;

      router.push(shareImportHref(taken.content.id));
    };

    apply();
    const unsubscribePending = subscribePendingShareImport(apply);
    const unsubscribeLock = privacySession.subscribe(apply);
    return () => {
      unsubscribePending();
      unsubscribeLock();
    };
  }, [user?.uid, pinReady, hasRealPin, router]);
}
