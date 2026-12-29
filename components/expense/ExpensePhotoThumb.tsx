import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { AlertCircle } from "lucide-react-native";

import { logError } from "@/lib/errors";
import { expensePhotoUrl } from "@/services/ledger/expenseAttachmentStore";
import type { ExpenseAttachment } from "@/shared/types/expense";
import { useTheme } from "@/theme/ThemeProvider";

/**
 * Signed URLs live 5 minutes. Reuse one for 4 so a gallery, its expanded view
 * and a re-render don't each ask the broker again; kept in memory only, never
 * persisted (SPENDLY-803).
 */
const URL_REUSE_MS = 4 * 60 * 1000;
const urlCache = new Map<string, { url: string; at: number }>();
const inFlight = new Map<string, Promise<string>>();

function signedUrlFor(path: string): Promise<string> {
  const hit = urlCache.get(path);
  if (hit && Date.now() - hit.at < URL_REUSE_MS) return Promise.resolve(hit.url);
  const pending = inFlight.get(path);
  if (pending) return pending;
  const request = expensePhotoUrl(path)
    .then((url) => {
      urlCache.set(path, { url, at: Date.now() });
      return url;
    })
    .finally(() => inFlight.delete(path));
  inFlight.set(path, request);
  return request;
}

/** A saved receipt photo's short-lived URL; null while loading, "failed" on error. */
export function useExpensePhotoUrl(path: string): string | null | "failed" {
  const [state, setState] = useState<string | null | "failed">(() => {
    const hit = urlCache.get(path);
    return hit && Date.now() - hit.at < URL_REUSE_MS ? hit.url : null;
  });
  useEffect(() => {
    let cancelled = false;
    signedUrlFor(path)
      .then((url) => !cancelled && setState(url))
      .catch((error) => {
        logError("expenseAttachments.url", error);
        if (!cancelled) setState("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [path]);
  return state;
}

/** One saved receipt photo, square-cropped. Tappable when `onPress` is set. */
export function ExpensePhotoThumb({
  attachment,
  size,
  label,
  onPress,
  selected,
  style,
}: {
  attachment: ExpenseAttachment;
  size: number;
  label: string;
  onPress?: () => void;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const url = useExpensePhotoUrl(attachment.path);
  const frame = {
    width: size,
    height: size,
    borderRadius: theme.radius.md,
    borderWidth: selected ? 2 : 1,
    borderColor: selected ? theme.colors.primary : theme.colors.border,
    backgroundColor: theme.colors.muted,
  };
  const body =
    url === "failed" ? (
      <View style={styles.fallback}>
        <AlertCircle size={18} color={theme.colors.mutedForeground} />
        <Text style={[styles.fallbackText, { color: theme.colors.mutedForeground }]}>Offline</Text>
      </View>
    ) : (
      <Image
        source={url ? { uri: url, cacheKey: attachment.path } : undefined}
        style={styles.fill}
        contentFit="cover"
        transition={150}
        accessibilityLabel={label}
        accessible={!onPress}
      />
    );
  if (!onPress) return <View style={[frame, styles.clip, style]}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      style={[frame, styles.clip, style]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  fill: { width: "100%", height: "100%" },
  fallback: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 },
  fallbackText: { fontSize: 10, fontWeight: "600" },
});
