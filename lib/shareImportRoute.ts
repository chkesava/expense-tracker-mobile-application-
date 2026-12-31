import type { Href } from "expo-router";

/**
 * SPENDLY-805: where a "Share to Spendly" payload goes, and who handles it.
 * Pure, so vitest can prove it without React Native.
 */

/** Only the Expense product (or the combined build) imports receipts, and only on Android. */
export function shouldHandleShareImports(product: string | null, platform: string): boolean {
  if (platform !== "android") return false;
  return product === null || product === "expense";
}

export const SHARE_IMPORT_ROUTE = "/transactions/import";

export function shareImportHref(shareId: string): Href {
  return `${SHARE_IMPORT_ROUTE}?shareId=${encodeURIComponent(shareId)}` as Href;
}
