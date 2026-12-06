/**
 * Device biometrics: expo-local-authentication on native, WebAuthn platform
 * authenticator (Windows Hello / Touch ID) on web.
 * Enrollment flag stored in SecureStore (native) / localStorage (web) under
 * key: vault_biometric_id. On web the value is the WebAuthn credential ID
 * rather than a sentinel, since authenticate() needs it to build
 * allowCredentials — see lib/webAuthn.web.ts.
 *
 * `isSupported`/`isRegistered` live in a module-level store (the
 * `lib/syncStatusStore.ts` pattern), not component state: `PrivacyLock` stays
 * mounted for the whole app session and reads this hook once at startup,
 * while `PrivacySection` reads it again inside Settings. A plain `useState`
 * per call site meant enabling biometrics in Settings never reached the
 * already-mounted lock screen's own copy of `isRegistered` until a full
 * reload. `useSyncExternalStore` fixes that: every consumer re-renders off
 * the same value.
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { logError } from "@/lib/errors";
import { secureKeyValue } from "@/lib/secureKeyValue";
import * as webAuthn from "@/lib/webAuthn";

const BIOMETRIC_KEY = "vault_biometric_id";
const IS_WEB = Platform.OS === "web";

let isSupportedState = false;
let isRegisteredState = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSupportedSnapshot(): boolean {
  return isSupportedState;
}

function getRegisteredSnapshot(): boolean {
  return isRegisteredState;
}

function setSupported(value: boolean) {
  if (isSupportedState === value) return;
  isSupportedState = value;
  notify();
}

function setRegistered(value: boolean) {
  if (isRegisteredState === value) return;
  isRegisteredState = value;
  notify();
}

async function refreshStatus() {
  try {
    if (IS_WEB) {
      const available = await webAuthn.isPlatformAuthenticatorAvailable();
      setSupported(available);

      const stored = await secureKeyValue.getItem(BIOMETRIC_KEY);
      setRegistered(Boolean(stored));
      return;
    }

    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    setSupported(hasHardware && enrolled);

    const stored = await SecureStore.getItemAsync(BIOMETRIC_KEY);
    setRegistered(Boolean(stored));
  } catch {
    setSupported(false);
    setRegistered(false);
  }
}

export function useBiometrics() {
  const isSupported = useSyncExternalStore(subscribe, getSupportedSnapshot, getSupportedSnapshot);
  const isRegistered = useSyncExternalStore(subscribe, getRegisteredSnapshot, getRegisteredSnapshot);

  useEffect(() => {
    void refreshStatus();
  }, []);

  const register = useCallback(async (): Promise<boolean> => {
    try {
      if (IS_WEB) {
        const available = await webAuthn.isPlatformAuthenticatorAvailable();
        if (!available) return false;

        const credentialId = await webAuthn.createLocalCredential();
        if (!credentialId) return false;

        await secureKeyValue.setItem(BIOMETRIC_KEY, credentialId);
        setRegistered(true);
        setSupported(true);
        return true;
      }

      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (!hasHardware || !enrolled) return false;

      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Enable biometrics for Vault",
        cancelLabel: "Cancel",
        disableDeviceFallback: false,
      });

      if (!result.success) return false;

      await SecureStore.setItemAsync(BIOMETRIC_KEY, "enabled");
      setRegistered(true);
      setSupported(true);
      return true;
    } catch (err) {
      logError("biometrics.biometricRegistration", err);
      return false;
    }
  }, []);

  const authenticate = useCallback(async (): Promise<boolean> => {
    try {
      if (IS_WEB) {
        const stored = await secureKeyValue.getItem(BIOMETRIC_KEY);
        if (!stored) return false;
        return await webAuthn.verifyLocalCredential(stored);
      }

      const stored = await SecureStore.getItemAsync(BIOMETRIC_KEY);
      if (!stored) return false;

      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Unlock Vault",
        cancelLabel: "Cancel",
        disableDeviceFallback: false,
      });

      return result.success;
    } catch (err) {
      logError("biometrics.biometricVerification", err);
      return false;
    }
  }, []);

  const unregister = useCallback(async () => {
    try {
      if (IS_WEB) {
        await secureKeyValue.removeItem(BIOMETRIC_KEY);
      } else {
        await SecureStore.deleteItemAsync(BIOMETRIC_KEY);
      }
    } catch {
      /* ignore */
    }
    setRegistered(false);
  }, []);

  return { isSupported, isRegistered, register, authenticate, unregister };
}
