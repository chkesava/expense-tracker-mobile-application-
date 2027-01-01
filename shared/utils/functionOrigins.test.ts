import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_FUNCTIONS_BACKUP_ORIGIN, functionOrigins, getFunctionsBackupOrigin, shouldTryNextOrigin } from "./functionOrigins";

describe("getFunctionsBackupOrigin", () => {
  const saved = process.env.EXPO_PUBLIC_FUNCTIONS_BACKUP_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_FUNCTIONS_BACKUP_URL;
    else process.env.EXPO_PUBLIC_FUNCTIONS_BACKUP_URL = saved;
  });

  it("defaults to the Cloudflare backup site", () => {
    delete process.env.EXPO_PUBLIC_FUNCTIONS_BACKUP_URL;
    expect(getFunctionsBackupOrigin()).toBe(DEFAULT_FUNCTIONS_BACKUP_ORIGIN);
  });

  it("takes the build env, trimmed, and an empty value disables the fallback", () => {
    process.env.EXPO_PUBLIC_FUNCTIONS_BACKUP_URL = "https://backup.example.com/";
    expect(getFunctionsBackupOrigin()).toBe("https://backup.example.com");
    process.env.EXPO_PUBLIC_FUNCTIONS_BACKUP_URL = "";
    expect(getFunctionsBackupOrigin()).toBe("");
  });
});

describe("functionOrigins", () => {
  it("is primary then backup, without blanks or repeats", () => {
    expect(functionOrigins("https://spendly-share.netlify.app/", "https://spendly-web-backup.pages.dev")).toEqual([
      "https://spendly-share.netlify.app",
      "https://spendly-web-backup.pages.dev",
    ]);
    expect(functionOrigins("", "https://b")).toEqual(["https://b"]);
    expect(functionOrigins("https://a", "")).toEqual(["https://a"]);
    expect(functionOrigins("https://a", "https://a/")).toEqual(["https://a"]);
    expect(functionOrigins("", "")).toEqual([]);
  });
});

describe("shouldTryNextOrigin", () => {
  it("retries on unreachable, timeout, missing function and server errors", () => {
    expect(shouldTryNextOrigin({ kind: "network" })).toBe(true);
    expect(shouldTryNextOrigin({ kind: "timeout" })).toBe(true);
    expect(shouldTryNextOrigin({ kind: "response", status: 404 })).toBe(true);
    expect(shouldTryNextOrigin({ kind: "response", status: 502 })).toBe(true);
    expect(shouldTryNextOrigin({ kind: "response", status: 503 })).toBe(true);
  });

  it("is final on answers about the request itself", () => {
    for (const status of [200, 400, 401, 403, 413, 422, 429]) {
      expect(shouldTryNextOrigin({ kind: "response", status }), String(status)).toBe(false);
    }
  });
});
