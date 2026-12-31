/**
 * SPENDLY-808: merchant identity and category suggestion for an imported
 * UPI transaction. Suggestions only: the review screen shows them, the user
 * can change them, and nothing here is stored.
 *
 * Reuses the merchant intelligence (SPENDLY-186): the registry's aliases and
 * VPA-local rules through `resolveMerchant`, the user's own corrections
 * through `merchantOverrides`, and the note keyword rules as the fallback.
 */

import { suggestCategoryFromNote } from "../../data/categoryTaxonomy";
import type { MerchantOverride, MerchantResolution } from "../../types/merchant";
import { merchantCategorySuggestion } from "../merchantCategory";
import { resolveMerchant } from "../merchantResolve";
import type { ImportedTransaction } from "./types";

export interface ImportSuggestion {
  /** Display name for the counterparty: the registry's canonical name when matched. */
  merchantName: string | null;
  merchantId: string | null;
  /** Expense category pair, or null when nothing fits. Not used for incomes. */
  category: string | null;
  subcategory: string | null;
  /** Income source for money received. */
  incomeSource: string | null;
  confidence: "high" | "medium" | "low" | "none";
  /** Where the category came from, for "why this category?". */
  provenance: "merchant" | "user_override" | "note" | "none";
  /** The underlying resolution, for the correction sheet later. */
  resolution: MerchantResolution | null;
}

/** Income source labels from INCOME_SOURCES that a UPI credit usually is. */
const INCOME_SOURCE_FOR_UPI = "Other Income";

/** The merchant text the resolver reads: the name, then the VPA as a matching hint. */
export function importMerchantText(tx: Pick<ImportedTransaction, "merchantName" | "upiId">): string {
  return [tx.merchantName, tx.upiId].filter(Boolean).join(" ").trim();
}

export function suggestForImport(
  tx: Pick<ImportedTransaction, "merchantName" | "upiId" | "direction" | "note">,
  overrides: readonly MerchantOverride[] = [],
): ImportSuggestion {
  const text = importMerchantText(tx);
  const kind = tx.direction === "income" ? "income" : "expense";
  const resolution = text
    ? resolveMerchant({ refKey: `import:${text}`, text, kind }, overrides)
    : null;

  const merchantName =
    resolution && resolution.merchantId && resolution.confidence !== "unknown"
      ? resolution.displayName
      : tx.merchantName;

  if (kind === "income") {
    return {
      merchantName,
      merchantId: resolution?.merchantId ?? null,
      category: null,
      subcategory: null,
      incomeSource: INCOME_SOURCE_FOR_UPI,
      confidence: resolution && resolution.merchantId ? resolution.confidence === "unknown" ? "none" : resolution.confidence : "none",
      provenance: "none",
      resolution,
    };
  }

  const fromMerchant = resolution ? merchantCategorySuggestion(resolution) : null;
  if (fromMerchant) {
    return {
      merchantName,
      merchantId: fromMerchant.merchantId,
      category: fromMerchant.category,
      subcategory: fromMerchant.subcategory,
      incomeSource: null,
      confidence: fromMerchant.confidence,
      provenance: fromMerchant.method === "user_override" || fromMerchant.method === "user_alias" ? "user_override" : "merchant",
      resolution,
    };
  }

  const fromNote = suggestCategoryFromNote([tx.merchantName, tx.note].filter(Boolean).join(" "));
  if (fromNote) {
    return {
      merchantName,
      merchantId: resolution?.merchantId ?? null,
      category: fromNote.category,
      subcategory: fromNote.subcategory,
      incomeSource: null,
      confidence: "low",
      provenance: "note",
      resolution,
    };
  }

  return {
    merchantName,
    merchantId: resolution?.merchantId ?? null,
    category: null,
    subcategory: null,
    incomeSource: null,
    confidence: "none",
    provenance: "none",
    resolution,
  };
}
