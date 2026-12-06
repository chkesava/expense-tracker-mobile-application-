import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createLocalCredential,
  isPlatformAuthenticatorAvailable,
  verifyLocalCredential,
} from "./webAuthn.web";

function notAllowedError(): Error {
  const err = new Error("cancelled");
  err.name = "NotAllowedError";
  return err;
}

describe("webAuthn.web", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i++) arr[i] = i % 256;
        return arr;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("isPlatformAuthenticatorAvailable", () => {
    it("is false when window/PublicKeyCredential is missing", async () => {
      vi.stubGlobal("window", undefined);
      expect(await isPlatformAuthenticatorAvailable()).toBe(false);
    });

    it("is false outside a secure context", async () => {
      vi.stubGlobal("window", { isSecureContext: false, PublicKeyCredential: {} });
      expect(await isPlatformAuthenticatorAvailable()).toBe(false);
    });

    it("reflects the platform authenticator check in a secure context", async () => {
      vi.stubGlobal("window", { isSecureContext: true, PublicKeyCredential: {} });
      vi.stubGlobal("PublicKeyCredential", {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
      });
      expect(await isPlatformAuthenticatorAvailable()).toBe(true);
    });

    it("is false if the platform check throws", async () => {
      vi.stubGlobal("window", { isSecureContext: true, PublicKeyCredential: {} });
      vi.stubGlobal("PublicKeyCredential", {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => {
          throw new Error("boom");
        },
      });
      expect(await isPlatformAuthenticatorAvailable()).toBe(false);
    });
  });

  describe("createLocalCredential", () => {
    it("returns the new credential's id on success", async () => {
      vi.stubGlobal("navigator", {
        credentials: { create: async () => ({ id: "cred-123" }) },
      });
      expect(await createLocalCredential()).toBe("cred-123");
    });

    it("returns null when the browser returns no credential", async () => {
      vi.stubGlobal("navigator", {
        credentials: { create: async () => null },
      });
      expect(await createLocalCredential()).toBeNull();
    });

    it("returns null without logging when the user cancels", async () => {
      vi.stubGlobal("navigator", {
        credentials: {
          create: async () => {
            throw notAllowedError();
          },
        },
      });
      expect(await createLocalCredential()).toBeNull();
    });

    it("returns null on an unexpected failure", async () => {
      vi.stubGlobal("navigator", {
        credentials: {
          create: async () => {
            throw new Error("unexpected");
          },
        },
      });
      expect(await createLocalCredential()).toBeNull();
    });
  });

  describe("verifyLocalCredential", () => {
    it("is true when an assertion comes back", async () => {
      vi.stubGlobal("navigator", {
        credentials: { get: async () => ({ id: "cred-123" }) },
      });
      expect(await verifyLocalCredential("AQIDBA")).toBe(true);
    });

    it("is false when the user cancels", async () => {
      vi.stubGlobal("navigator", {
        credentials: {
          get: async () => {
            throw notAllowedError();
          },
        },
      });
      expect(await verifyLocalCredential("AQIDBA")).toBe(false);
    });

    it("is false when there is no matching credential", async () => {
      vi.stubGlobal("navigator", {
        credentials: { get: async () => null },
      });
      expect(await verifyLocalCredential("AQIDBA")).toBe(false);
    });
  });
});
