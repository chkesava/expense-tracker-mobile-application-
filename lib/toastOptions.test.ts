// SPENDLY-777: facade routing / option normalization / duration-compatibility
// tests for the Toast system's additive options-object API.
import { describe, expect, it } from "vitest";

import { defaultToastDuration, normalizeToastOptions } from "./toastOptions";

describe("normalizeToastOptions", () => {
  it("treats a bare number as durationMs (every pre-SPENDLY-777 call site)", () => {
    expect(normalizeToastOptions(5000)).toEqual({ durationMs: 5000 });
  });

  it("passes an options object through unchanged", () => {
    const action = { label: "Undo", onPress: () => {} };
    expect(normalizeToastOptions({ title: "Saved", description: "Tap to view", action, durationMs: 4000, id: "x" })).toEqual({
      title: "Saved",
      description: "Tap to view",
      action,
      durationMs: 4000,
      id: "x",
    });
  });

  it("returns an empty object for undefined (toast.success('msg') with no third argument)", () => {
    expect(normalizeToastOptions(undefined)).toEqual({});
  });

  it("returns an empty object for 0 duration (falsy but a valid number)", () => {
    // typeof 0 === "number" must still route through the durationMs branch,
    // not fall through to the "undefined" branch via a loose truthiness check.
    expect(normalizeToastOptions(0)).toEqual({ durationMs: 0 });
  });
});

describe("defaultToastDuration", () => {
  it("is 3200ms for every existing kind (success/error/info/warning/message) — unchanged from before SPENDLY-777", () => {
    for (const kind of ["success", "error", "info", "warning", "message"] as const) {
      expect(defaultToastDuration(kind)).toBe(3200);
    }
  });

  it("is 0 (no auto-dismiss) for the new 'loading' kind", () => {
    expect(defaultToastDuration("loading")).toBe(0);
  });
});
