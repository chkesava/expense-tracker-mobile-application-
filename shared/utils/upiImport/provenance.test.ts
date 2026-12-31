import { describe, expect, it } from "vitest";

import { provenanceFields } from "./provenance";

/**
 * SPENDLY-808: an import stamps its provenance; a typed-in row adds nothing,
 * so existing documents stay byte-identical.
 */
describe("provenanceFields", () => {
  it("adds nothing when there is no provenance", () => {
    expect(provenanceFields(undefined)).toEqual({});
  });

  it("stamps the import fields and omits empty optional ids (Firestore rejects undefined)", () => {
    expect(
      provenanceFields({ importSource: "upi_share", importSourceApp: "google_pay", importMethod: "text", upiReferenceId: "636012345678", upiId: "swiggy@upi" })
    ).toEqual({ importSource: "upi_share", importSourceApp: "google_pay", importMethod: "text", upiReferenceId: "636012345678", upiId: "swiggy@upi" });

    const noIds = provenanceFields({ importSource: "upi_share", importSourceApp: "unknown", importMethod: "ocr" });
    expect(noIds).toEqual({ importSource: "upi_share", importSourceApp: "unknown", importMethod: "ocr" });
    expect("upiReferenceId" in noIds).toBe(false);
    expect("upiId" in noIds).toBe(false);
  });
});
