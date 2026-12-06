/**
 * Native stub for `lib/webAuthn.web.ts` — SPENDLY ad hoc (web biometrics).
 *
 * There is no WebAuthn on React Native; native biometrics go through
 * `expo-local-authentication` instead (see `hooks/useBiometrics.ts`). This
 * file exists only so the platform-extension import resolves on native; it is
 * never actually called there.
 */

export async function isPlatformAuthenticatorAvailable(): Promise<boolean> {
  return false;
}

export async function createLocalCredential(): Promise<string | null> {
  return null;
}

export async function verifyLocalCredential(
  _credentialId: string,
): Promise<boolean> {
  return false;
}
