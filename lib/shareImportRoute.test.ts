import { describe, expect, it } from "vitest";

import { resolveAndroidBackAction } from "@/shared/config/navigation";
import { isRestorableRoute } from "@/shared/config/routeRestoration";
import { SHARE_IMPORT_ROUTE, shareImportHref, shouldHandleShareImports } from "./shareImportRoute";

describe("shouldHandleShareImports", () => {
  it("runs for the Expense product and the combined build on Android only", () => {
    expect(shouldHandleShareImports("expense", "android")).toBe(true);
    expect(shouldHandleShareImports(null, "android")).toBe(true);
    expect(shouldHandleShareImports("nutrition", "android")).toBe(false);
    expect(shouldHandleShareImports("ganesh", "android")).toBe(false);
    expect(shouldHandleShareImports("expense", "ios")).toBe(false);
    expect(shouldHandleShareImports("expense", "web")).toBe(false);
  });
});

describe("shareImportHref", () => {
  it("points at the review screen with the share id in the query", () => {
    expect(shareImportHref("abc-123")).toBe("/transactions/import?shareId=abc-123");
    expect(shareImportHref("a b")).toBe("/transactions/import?shareId=a%20b");
  });

  it("is a sub-screen: Android back pops it, and a restart never restores it", () => {
    expect(resolveAndroidBackAction(`${SHARE_IMPORT_ROUTE}?shareId=x`)).toBe("pop");
    // The payload lives in memory only, so restoring the screen would show nothing.
    expect(isRestorableRoute(SHARE_IMPORT_ROUTE)).toBe(false);
    expect(isRestorableRoute(`${SHARE_IMPORT_ROUTE}?shareId=x`)).toBe(false);
    // The rest of /transactions/ keeps restoring.
    expect(isRestorableRoute("/transactions/exp-1")).toBe(true);
  });
});
