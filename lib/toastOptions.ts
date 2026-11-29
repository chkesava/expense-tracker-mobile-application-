// SPENDLY-777: pure logic for lib/toast.tsx's additive options-object API
// (toast.success(msg, { title, description, action, durationMs, id })),
// extracted so it can be unit tested without importing React Native
// (lib/toast.tsx pulls in react-native/react-native-safe-area-context/
// react-native-reanimated, none of which load under vitest's plain "node"
// environment — see vitest.config.ts).
export type ToastKind = "success" | "error" | "info" | "warning" | "message" | "loading";

export type ToastAction = { label: string; onPress: () => void };

export type ToastOptions = {
  title?: string;
  description?: string;
  action?: ToastAction;
  durationMs?: number;
  /** Replaces an existing toast in place (used by `toast.promise`) instead of adding a new one. */
  id?: string;
};

/**
 * Accepts the legacy `durationMs?: number` shape (every call site before
 * SPENDLY-777) or the new options object — so
 * `toast.success("Saved")`, `toast.success("Saved", 5000)` and
 * `toast.success("Saved", { title: "Done", durationMs: 5000 })` all work.
 */
export function normalizeToastOptions(durationMsOrOptions?: number | ToastOptions): ToastOptions {
  if (typeof durationMsOrOptions === "number") return { durationMs: durationMsOrOptions };
  return durationMsOrOptions ?? {};
}

/** The default duration per kind, matching the behaviour already in lib/toast.tsx's `show()`. */
export function defaultToastDuration(kind: ToastKind): number {
  // "loading" has no default auto-dismiss — it's meant to be replaced (same
  // id, via toast.promise) or dismissed manually.
  return kind === "loading" ? 0 : 3200;
}
