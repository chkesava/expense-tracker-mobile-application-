import { beforeEach, describe, expect, it, vi } from "vitest";

const picker = vi.hoisted(() => ({
  requestCameraPermissionsAsync: vi.fn(),
  requestMediaLibraryPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));
vi.mock("expo-image-picker", () => picker);

const files = vi.hoisted(() => ({
  uploadDocumentObject: vi.fn(),
  removeDocumentObject: vi.fn(),
  createDocumentSignedUrl: vi.fn(),
  spendlyFilesProject: vi.fn(),
}));
vi.mock("@/services/accounts/spendlyFilesClient", () => files);

const goal = vi.hoisted(() => {
  class GoalImageError extends Error {}
  return { GoalImageError, prepareGoalImage: vi.fn() };
});
vi.mock("@/services/goals/goalImageStore", () => goal);

vi.mock("@/lib/errors", () => ({ logWarning: vi.fn() }));
let idSeq = 0;
vi.mock("@/lib/id", () => ({ newId: () => `id-${++idSeq}` }));

import {
  ExpenseAttachmentError,
  attachPhotosToSavedExpense,
  expensePhotosAvailable,
  pickExpensePhotos,
  prepareExpensePhoto,
  saveEditedExpensePhotos,
  type ExpensePhotoDraft,
} from "./expenseAttachmentStore";
import type { ExpenseAttachment } from "@/shared/types/expense";

const draft = (id: string): ExpensePhotoDraft => ({ id, uri: `file:///${id}.jpg`, sizeBytes: 1000, width: 800, height: 600 });
const saved = (id: string): ExpenseAttachment => ({
  id,
  path: `users/u1/expenses/e1/${id}/receipt.jpg`,
  mimeType: "image/jpeg",
  sizeBytes: 1000,
  width: 800,
  height: 600,
  uploadedAtMs: 5,
});
const asset = (over: Record<string, unknown> = {}) => ({ uri: "file:///p.jpg", mimeType: "image/jpeg", width: 1200, height: 900, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  idSeq = 0;
  picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: true });
  picker.requestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: true });
  files.uploadDocumentObject.mockResolvedValue(undefined);
  files.removeDocumentObject.mockResolvedValue(undefined);
});

describe("pickExpensePhotos", () => {
  it("gallery: asks for photo access only when invoked, allows several up to the limit", async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [asset(), asset({ uri: "file:///q.jpg" })] });
    const { photos, skipped } = await pickExpensePhotos("library", 3);
    expect(picker.requestMediaLibraryPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(picker.launchImageLibraryAsync).toHaveBeenCalledWith(
      expect.objectContaining({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: 3 })
    );
    expect(photos.map((p) => p.uri)).toEqual(["file:///p.jpg", "file:///q.jpg"]);
    expect(skipped).toBe(0);
  });

  it("camera: asks for camera access and returns the captured photo", async () => {
    picker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [asset()] });
    const { photos } = await pickExpensePhotos("camera", 5);
    expect(picker.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(picker.launchCameraAsync).toHaveBeenCalled();
    expect(photos).toHaveLength(1);
  });

  it("explains a denied permission and never opens the picker", async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false });
    await expect(pickExpensePhotos("camera", 5)).rejects.toThrow(/Camera access is off/);
    picker.requestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: false });
    await expect(pickExpensePhotos("library", 5)).rejects.toBeInstanceOf(ExpenseAttachmentError);
    expect(picker.launchCameraAsync).not.toHaveBeenCalled();
    expect(picker.launchImageLibraryAsync).not.toHaveBeenCalled();
  });

  it("treats cancel as nothing picked", async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: true, assets: null });
    expect(await pickExpensePhotos("library", 5)).toEqual({ photos: [], skipped: 0 });
  });

  it("skips unsupported files, and refuses when none are usable", async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [asset(), asset({ mimeType: "image/gif" })] });
    expect((await pickExpensePhotos("library", 5)).skipped).toBe(1);
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [asset({ mimeType: "application/pdf" })] });
    await expect(pickExpensePhotos("library", 5)).rejects.toThrow(/JPEG, PNG, WebP or HEIC/);
  });

  it("does nothing when no slot is left", async () => {
    expect(await pickExpensePhotos("library", 0)).toEqual({ photos: [], skipped: 0 });
    expect(picker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe("prepareExpensePhoto", () => {
  it("normalises with the goal pipeline and assigns a path-safe id", async () => {
    goal.prepareGoalImage.mockResolvedValue({ uri: "file:///out.jpg", sizeBytes: 900, width: 1600, height: 1200 });
    expect(await prepareExpensePhoto({ uri: "x", width: 4000, height: 3000 })).toEqual({
      id: "id-1",
      uri: "file:///out.jpg",
      sizeBytes: 900,
      width: 1600,
      height: 1200,
    });
  });

  it("turns a size/type rejection into a user-facing attachment error", async () => {
    goal.prepareGoalImage.mockRejectedValue(new goal.GoalImageError("That image is still over 10 MB"));
    await expect(prepareExpensePhoto({ uri: "x", width: 1, height: 1 })).rejects.toBeInstanceOf(ExpenseAttachmentError);
  });
});

describe("attachPhotosToSavedExpense (after a create)", () => {
  it("uploads to stable per-photo paths, then writes the list once", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const statuses: string[] = [];
    const result = await attachPhotosToSavedExpense({
      uid: "u1",
      expenseId: "e1",
      drafts: [draft("a1"), draft("a2")],
      alreadySaved: [],
      save,
      onStatus: (id, s) => statuses.push(`${id}:${s}`),
      nowMs: 7,
    });
    expect(files.uploadDocumentObject).toHaveBeenCalledWith("users/u1/expenses/e1/a1/receipt.jpg", "file:///a1.jpg", "image/jpeg", 1000);
    expect(files.uploadDocumentObject).toHaveBeenCalledWith("users/u1/expenses/e1/a2/receipt.jpg", "file:///a2.jpg", "image/jpeg", 1000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.saved.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(result.failed).toEqual([]);
    expect(statuses).toContain("a1:done");
  });

  it("keeps a failed upload for Retry and saves the rest", async () => {
    files.uploadDocumentObject.mockImplementation(async (path: string) => {
      if (path.includes("/a2/")) throw new Error("No internet connection.");
    });
    const save = vi.fn().mockResolvedValue(undefined);
    const result = await attachPhotosToSavedExpense({ uid: "u1", expenseId: "e1", drafts: [draft("a1"), draft("a2")], alreadySaved: [], save });
    expect(result.saved.map((a) => a.id)).toEqual(["a1"]);
    expect(result.failed).toEqual([{ id: "a2", message: "No internet connection." }]);
  });

  it("a retry reuses the same path and never duplicates the reference", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const result = await attachPhotosToSavedExpense({
      uid: "u1",
      expenseId: "e1",
      drafts: [draft("a2")],
      alreadySaved: [saved("a1"), saved("a2")],
      save,
    });
    expect(files.uploadDocumentObject).toHaveBeenCalledWith("users/u1/expenses/e1/a2/receipt.jpg", expect.anything(), "image/jpeg", 1000);
    expect(save.mock.calls[0][0].map((a: ExpenseAttachment) => a.id)).toEqual(["a1", "a2"]);
    expect(result.saved).toHaveLength(2);
  });

  it("writes nothing when every upload failed (e.g. offline or the expense isn't synced yet)", async () => {
    files.uploadDocumentObject.mockRejectedValue(new Error("You do not have permission to open this document."));
    const save = vi.fn();
    const result = await attachPhotosToSavedExpense({ uid: "u1", expenseId: "e1", drafts: [draft("a1")], alreadySaved: [], save });
    expect(save).not.toHaveBeenCalled();
    expect(result.saved).toEqual([]);
    expect(result.failed).toEqual([{ id: "a1", message: "The expense hasn't synced yet. Try again once you're online." }]);
  });

  it("if the list write fails, deletes this attempt's uploads and reports them failed", async () => {
    const save = vi.fn().mockRejectedValue(new Error("offline"));
    const result = await attachPhotosToSavedExpense({ uid: "u1", expenseId: "e1", drafts: [draft("a1")], alreadySaved: [saved("a0")], save });
    expect(files.removeDocumentObject).toHaveBeenCalledWith("users/u1/expenses/e1/a1/receipt.jpg");
    expect(result.saved.map((a) => a.id)).toEqual(["a0"]);
    expect(result.failed.map((f) => f.id)).toEqual(["a1"]);
  });
});

describe("saveEditedExpensePhotos (an edit)", () => {
  it("uploads, commits the final list once, then deletes removed objects", async () => {
    const order: string[] = [];
    files.uploadDocumentObject.mockImplementation(async () => void order.push("upload"));
    files.removeDocumentObject.mockImplementation(async (p: string) => void order.push(`remove:${p}`));
    const commit = vi.fn(async () => void order.push("commit"));
    const next = await saveEditedExpensePhotos({
      uid: "u1",
      expenseId: "e1",
      saved: [saved("a1"), saved("a2")],
      removedIds: ["a1"],
      drafts: [draft("n1")],
      commit,
    });
    expect(next.map((a) => a.id)).toEqual(["a2", "n1"]);
    expect(order).toEqual(["upload", "commit", "remove:users/u1/expenses/e1/a1/receipt.jpg"]);
  });

  it("an upload failure writes nothing, keeps saved photos and cleans up this attempt", async () => {
    files.uploadDocumentObject.mockImplementation(async (path: string) => {
      if (path.includes("/n2/")) throw new Error("No internet connection.");
    });
    const commit = vi.fn();
    await expect(
      saveEditedExpensePhotos({ uid: "u1", expenseId: "e1", saved: [saved("a1")], removedIds: ["a1"], drafts: [draft("n1"), draft("n2")], commit })
    ).rejects.toThrow(/Nothing was changed/);
    expect(commit).not.toHaveBeenCalled();
    expect(files.removeDocumentObject).toHaveBeenCalledTimes(1);
    expect(files.removeDocumentObject).toHaveBeenCalledWith("users/u1/expenses/e1/n1/receipt.jpg");
  });

  it("a failed commit deletes the new uploads and never touches the saved photos", async () => {
    const commit = vi.fn().mockRejectedValue(new Error("Past months are locked"));
    await expect(
      saveEditedExpensePhotos({ uid: "u1", expenseId: "e1", saved: [saved("a1")], removedIds: ["a1"], drafts: [draft("n1")], commit })
    ).rejects.toThrow("Past months are locked");
    expect(files.removeDocumentObject).toHaveBeenCalledTimes(1);
    expect(files.removeDocumentObject).toHaveBeenCalledWith("users/u1/expenses/e1/n1/receipt.jpg");
  });

  it("removal only: commits the shorter list, then deletes", async () => {
    const commit = vi.fn().mockResolvedValue(undefined);
    const next = await saveEditedExpensePhotos({ uid: "u1", expenseId: "e1", saved: [saved("a1")], removedIds: ["a1"], drafts: [], commit });
    expect(next).toEqual([]);
    expect(commit).toHaveBeenCalledWith([]);
    expect(files.uploadDocumentObject).not.toHaveBeenCalled();
    expect(files.removeDocumentObject).toHaveBeenCalledWith("users/u1/expenses/e1/a1/receipt.jpg");
  });
});

describe("expensePhotosAvailable", () => {
  it("is false when spendly-files isn't configured (test builds)", () => {
    files.spendlyFilesProject.mockReturnValue(null);
    expect(expensePhotosAvailable()).toBe(false);
    files.spendlyFilesProject.mockReturnValue({ url: "u", publishableKey: "k" });
    expect(expensePhotosAvailable()).toBe(true);
  });
});
