import type { ImportProvenance } from "../../types/expense";

/**
 * SPENDLY-808: the fields a "Share to Spendly" import stamps on an expense or
 * income. Firestore rejects undefined, and a typed-in row must stay
 * byte-identical, so an absent provenance adds nothing at all.
 */
export function provenanceFields(provenance: ImportProvenance | undefined): Partial<ImportProvenance> {
  if (!provenance) return {};
  return {
    importSource: provenance.importSource,
    importSourceApp: provenance.importSourceApp,
    importMethod: provenance.importMethod,
    ...(provenance.upiReferenceId ? { upiReferenceId: provenance.upiReferenceId } : {}),
    ...(provenance.upiId ? { upiId: provenance.upiId } : {}),
  };
}
