/**
 * Local-only WebAuthn gate for the web build's Privacy Lock — SPENDLY ad hoc
 * (web biometrics).
 *
 * `expo-local-authentication` has no web implementation, so `useBiometrics`
 * used to disable itself entirely on web (`Platform.OS !== "web"`). Laptop
 * browsers do expose a *platform authenticator* — Windows Hello (face or
 * fingerprint) or Touch ID — through the WebAuthn API, so this module gives
 * the web build the same "did the OS let this user past biometrics" boolean
 * that native gets from `expo-local-authentication`.
 *
 * There is no backend relying party here — nothing about this app signs
 * requests server-side, and neither did the native biometric check this
 * mirrors. The challenge below is generated locally and never sent anywhere
 * or verified against anything; its only job is to make the browser invoke
 * the platform authenticator and refuse to return an assertion unless the
 * user actually completes it. That is the same trust boundary the PIN vault
 * already operates in (see `lib/secureKeyValue.web.ts`): client-side only,
 * not a hardware-backed secret from JS's point of view, but the signing
 * itself happens inside the OS/browser's secure enclave, not in script.
 */

import { logError } from "@/lib/errors";

function randomChallenge(): BufferSource {
  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  return challenge as BufferSource;
}

function base64UrlToBytes(value: string): BufferSource {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes as BufferSource;
}

export async function isPlatformAuthenticatorAvailable(): Promise<boolean> {
  try {
    if (typeof window === "undefined" || !window.PublicKeyCredential) return false;
    if (!window.isSecureContext) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function createLocalCredential(): Promise<string | null> {
  try {
    const userId = randomChallenge();
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge(),
        rp: { name: "Spendly" },
        user: {
          id: userId,
          name: "vault",
          displayName: "Vault",
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 }, // ES256
          { type: "public-key", alg: -257 }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
        },
        timeout: 60000,
        attestation: "none",
      },
    })) as PublicKeyCredential | null;

    if (!credential) return null;
    return credential.id;
  } catch (err) {
    // NotAllowedError covers the user cancelling or dismissing the prompt —
    // an expected outcome, not a bug, and logging it as an error would be
    // noisy and misleading.
    if (!(err instanceof Error) || err.name !== "NotAllowedError") {
      logError("biometrics.webAuthnRegistration", err);
    }
    return null;
  }
}

export async function verifyLocalCredential(credentialId: string): Promise<boolean> {
  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: randomChallenge(),
        allowCredentials: [
          {
            type: "public-key",
            id: base64UrlToBytes(credentialId),
            transports: ["internal"],
          },
        ],
        userVerification: "required",
        timeout: 60000,
      },
    });
    return Boolean(assertion);
  } catch (err) {
    if (!(err instanceof Error) || err.name !== "NotAllowedError") {
      logError("biometrics.webAuthnVerification", err);
    }
    return false;
  }
}
