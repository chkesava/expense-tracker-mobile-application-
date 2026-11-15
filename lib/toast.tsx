import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CheckCircle2,
  XCircle,
  Info,
  AlertTriangle,
  type LucideIcon,
} from "lucide-react-native";
import { Toast as GluestackToast, ToastTitle as GluestackToastTitle } from "@/components/ui/toast/index";

import { ShellThemeScope, useTheme } from "@/theme/ThemeProvider";
import { haptic } from "@/lib/haptics";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { SPENDLY_DIALOG_MAX_WIDTH } from "@/shared/utils/responsiveLayout";
import { activeToastHost, addToastHost, removeToastHost, ROOT_TOAST_HOST } from "@/lib/toastHosts";
import { useSpendlyDesignScope } from "@/components/ui/designScope";
// SPENDLY-777: imported by its virtual module name, resolved per-product by
// metro.config.js — never `@/components/ui/ToastItemTamagui` directly. This
// file is shared by all three products (164 callers), so a direct import
// here would statically bundle tamagui and the Iconoir-backed icon
// registry into Ganesh/Nutrition even though they never render this
// component (Metro bundles by static imports, not the runtime
// `designScope === "tamagui"` check below) — verified the hard way via a
// real `expo export` + bundle grep; see
// docs/SPENDLY-777-tamagui-core-toast.md.
import ToastItemTamagui from "toast-tamagui-item";
import {
  defaultToastDuration,
  normalizeToastOptions,
  type ToastAction,
  type ToastKind,
  type ToastOptions,
} from "@/lib/toastOptions";

export type { ToastAction, ToastKind, ToastOptions } from "@/lib/toastOptions";

type ToastItem = {
  id: string;
  kind: ToastKind;
  message: string;
  duration: number;
  title?: string;
  description?: string;
  action?: ToastAction;
};

type ToastApi = {
  show: (message: string, kind?: ToastKind, durationMsOrOptions?: number | ToastOptions) => string;
  success: (message: string, durationMsOrOptions?: number | ToastOptions) => string;
  error: (message: string, durationMsOrOptions?: number | ToastOptions) => string;
  info: (message: string, durationMsOrOptions?: number | ToastOptions) => string;
  warning: (message: string, durationMsOrOptions?: number | ToastOptions) => string;
  /** Shows a persistent "loading" toast; dismiss it manually or with another `show(..., { id })` call. */
  loading: (message: string, options?: Omit<ToastOptions, "durationMs">) => string;
  /**
   * Shows a loading toast immediately, then transitions it (in place, same
   * id) to success or error once `promise` settles. Returns the promise's
   * own result/rejection unchanged, so it composes with existing
   * `await somePromise` call sites.
   */
  promise: <T>(
    promise: Promise<T>,
    messages: { loading: string; success: string | ((value: T) => string); error: string | ((error: unknown) => string) }
  ) => Promise<T>;
  dismiss: (id?: string) => void;
};

const ToastContext = createContext<ToastApi | undefined>(undefined);

/** SPENDLY-708: what an open sheet needs to draw the toasts itself. */
type ToastHostState = {
  items: ToastItem[];
  dismiss: (id: string) => void;
  active: string;
  register: (id: string) => () => void;
};

const ToastHostContext = createContext<ToastHostState | undefined>(undefined);

let externalApi: ToastApi | null = null;
const NOOP_ID = "";

/** Imperative toast API (mirrors web `lib/toast.ts` surface for Phase 1). */
export const toast: ToastApi = {
  show: (message, kind = "message", opts) => externalApi?.show(message, kind, opts) ?? NOOP_ID,
  success: (message, opts) => externalApi?.success(message, opts) ?? NOOP_ID,
  error: (message, opts) => externalApi?.error(message, opts) ?? NOOP_ID,
  info: (message, opts) => externalApi?.info(message, opts) ?? NOOP_ID,
  warning: (message, opts) => externalApi?.warning(message, opts) ?? NOOP_ID,
  loading: (message, opts) => externalApi?.loading(message, opts) ?? NOOP_ID,
  promise: (promise, messages) => externalApi?.promise(promise, messages) ?? promise,
  dismiss: (id) => externalApi?.dismiss(id),
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [hosts, setHosts] = useState<string[]>([]);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id?: string) => {
    if (!id) {
      timers.current.forEach(clearTimeout);
      timers.current.clear();
      setItems([]);
      return;
    }
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setItems((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const show = useCallback(
    (message: string, kind: ToastKind = "message", durationMsOrOptions?: number | ToastOptions) => {
      const opts = normalizeToastOptions(durationMsOrOptions);
      // "loading" has no default auto-dismiss — it's meant to be replaced
      // (same id, via toast.promise) or dismissed manually.
      const duration = opts.durationMs ?? defaultToastDuration(kind);
      const id = opts.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const existingTimer = timers.current.get(id);
      if (existingTimer) clearTimeout(existingTimer);

      setItems((prev) => {
        const withoutReplaced = prev.filter((i) => i.id !== id);
        const next = { id, kind, message, duration, title: opts.title, description: opts.description, action: opts.action };
        return [...withoutReplaced.slice(-3), next];
      });

      if (duration > 0) {
        const timer = setTimeout(() => dismiss(id), duration);
        timers.current.set(id, timer);
      } else {
        timers.current.delete(id);
      }

      // Trigger tactile haptics based on toast kind
      if (kind === "success") {
        void haptic.success();
      } else if (kind === "error") {
        void haptic.error();
      }
      return id;
    },
    [dismiss]
  );

  const promiseToast = useCallback(
    <T,>(
      promiseValue: Promise<T>,
      messages: { loading: string; success: string | ((value: T) => string); error: string | ((error: unknown) => string) }
    ): Promise<T> => {
      const id = show(messages.loading, "loading");
      return promiseValue.then(
        (value) => {
          show(typeof messages.success === "function" ? messages.success(value) : messages.success, "success", { id });
          return value;
        },
        (err) => {
          show(typeof messages.error === "function" ? messages.error(err) : messages.error, "error", { id });
          throw err;
        }
      );
    },
    [show]
  );

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (m, d) => show(m, "success", d),
      error: (m, d) => show(m, "error", d),
      info: (m, d) => show(m, "info", d),
      warning: (m, d) => show(m, "warning", d),
      loading: (m, o) => show(m, "loading", o),
      promise: promiseToast,
      dismiss,
    }),
    [show, dismiss, promiseToast]
  );

  externalApi = api;

  const register = useCallback((id: string) => {
    setHosts((prev) => addToastHost(prev, id));
    return () => setHosts((prev) => removeToastHost(prev, id));
  }, []);
  const active = activeToastHost(hosts);
  const hostState = useMemo<ToastHostState>(
    () => ({ items, dismiss, active, register }),
    [items, dismiss, active, register]
  );

  return (
    <ToastContext.Provider value={api}>
      <ToastHostContext.Provider value={hostState}>
        {children}
        {/* SPENDLY-604: toasts match a shell that pins its palette. */}
        {active === ROOT_TOAST_HOST ? (
          <ShellThemeScope>
            <ToastViewport items={items} onDismiss={dismiss} />
          </ShellThemeScope>
        ) : null}
      </ToastHostContext.Provider>
    </ToastContext.Provider>
  );
}

/**
 * SPENDLY-708: draws the toasts inside an open sheet's own window, which sits
 * above the app's main view on web and native. Rendered by
 * `components/common/Modal` while it is open; only the newest open sheet draws
 * them, and the main view takes them back when it closes.
 */
export function ToastSheetHost() {
  const state = useContext(ToastHostContext);
  const id = useId();
  const register = state?.register;
  useEffect(() => (register ? register(id) : undefined), [register, id]);
  if (!state || state.active !== id) return null;
  return (
    <ShellThemeScope>
      <ToastViewport items={state.items} onDismiss={state.dismiss} />
    </ShellThemeScope>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

function ToastViewport({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  const { isCompact } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const designScope = useSpendlyDesignScope();

  const kindColor = (kind: ToastKind) => {
    switch (kind) {
      case "success":
        return theme.colors.success;
      case "error":
        return theme.colors.destructive;
      case "warning":
        return theme.colors.warning;
      case "info":
        return theme.colors.primary;
      default:
        return theme.colors.foreground;
    }
  };

  const kindIcon = (kind: ToastKind): LucideIcon | null => {
    switch (kind) {
      case "success":
        return CheckCircle2;
      case "error":
        return XCircle;
      case "warning":
        return AlertTriangle;
      case "info":
        return Info;
      default:
        return null;
    }
  };

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.viewport,
        { bottom: Math.max(insets.bottom, 16) + 8 },
        // SPENDLY-559: on tablet/desktop web a toast is a centred pill, not a
        // bar across the browser. Phones and native are unchanged.
        isCompact ? null : styles.viewportWide,
      ]}
    >
      {items.map((item) =>
        designScope === "tamagui" ? (
          <ToastItemTamagui
            key={item.id}
            tone={item.kind}
            title={item.title}
            message={item.message}
            description={item.description}
            action={item.action}
            onDismiss={() => onDismiss(item.id)}
          />
        ) : (
          (() => {
            const Icon = kindIcon(item.kind);
            // Gluestack's `action` prop has no "loading" variant; "loading"
            // toasts are a SPENDLY-777 addition primarily for the Tamagui
            // path above — map to "muted" here so the legacy path (Ganesh,
            // Nutrition) never crashes if it's ever reached.
            const mappedAction = item.kind === "message" || item.kind === "loading" ? "muted" : item.kind;
            return (
              <Pressable key={item.id} onPress={() => onDismiss(item.id)}>
                <GluestackToast action={mappedAction as any} variant="solid">
                  {Icon ? <Icon size={18} color={kindColor(item.kind)} style={{ marginRight: 8 }} /> : null}
                  <GluestackToastTitle>{item.title ? `${item.title}: ${item.message}` : item.message}</GluestackToastTitle>
                </GluestackToast>
              </Pressable>
            );
          })()
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 9999,
    gap: 8,
  },
  viewportWide: {
    maxWidth: SPENDLY_DIALOG_MAX_WIDTH,
    marginHorizontal: "auto",
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
});
