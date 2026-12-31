import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SharedContent } from "@/modules/share-receiver/src/ShareReceiver.types";
import {
  expectInitialShareImport,
  forgetShareImport,
  getShareImport,
  hasPendingShareImport,
  peekPendingShareImport,
  resetPendingShareImportForTests,
  setPendingShareImport,
  settleInitialShareImport,
  subscribePendingShareImport,
  takePendingShareImport,
} from "./pendingShareImport";

function content(id: string, text = "Paid ₹450 to Swiggy"): SharedContent {
  return {
    id,
    action: "send",
    mimeType: "text/plain",
    text,
    html: null,
    subject: null,
    files: [],
    receivedAtMs: 1_700_000_000_000,
  };
}

describe("pendingShareImport", () => {
  beforeEach(() => resetPendingShareImportForTests());

  it("starts empty", () => {
    expect(hasPendingShareImport()).toBe(false);
    expect(peekPendingShareImport()).toBeNull();
    expect(takePendingShareImport()).toBeNull();
  });

  it("counts as pending while the cold-start payload is still being read", () => {
    expectInitialShareImport();
    expect(hasPendingShareImport()).toBe(true);
    expect(peekPendingShareImport()).toBeNull();
    settleInitialShareImport();
    expect(hasPendingShareImport()).toBe(false);
  });

  it("delivers a share exactly once", () => {
    setPendingShareImport({ content: content("a"), launch: "cold" });
    expect(hasPendingShareImport()).toBe(true);
    expect(takePendingShareImport()?.content.id).toBe("a");
    expect(hasPendingShareImport()).toBe(false);
    expect(takePendingShareImport()).toBeNull();
  });

  it("keeps the payload readable by id after it was taken", () => {
    setPendingShareImport({ content: content("a"), launch: "warm" });
    takePendingShareImport();
    expect(getShareImport("a")?.text).toBe("Paid ₹450 to Swiggy");
    forgetShareImport("a");
    expect(getShareImport("a")).toBeNull();
    expect(getShareImport(undefined)).toBeNull();
  });

  it("a newer share replaces the older payload", () => {
    setPendingShareImport({ content: content("a"), launch: "cold" });
    setPendingShareImport({ content: content("b", "Received ₹200"), launch: "warm" });
    expect(peekPendingShareImport()?.content.id).toBe("b");
    expect(getShareImport("a")).toBeNull();
    expect(getShareImport("b")?.text).toBe("Received ₹200");
  });

  it("notifies subscribers on set and take, and survives a throwing subscriber", () => {
    const seen = vi.fn();
    subscribePendingShareImport(() => {
      throw new Error("boom");
    });
    const unsubscribe = subscribePendingShareImport(seen);
    setPendingShareImport({ content: content("a"), launch: "cold" });
    takePendingShareImport();
    expect(seen).toHaveBeenCalledTimes(2);
    unsubscribe();
    setPendingShareImport({ content: content("b"), launch: "cold" });
    expect(seen).toHaveBeenCalledTimes(2);
  });
});
