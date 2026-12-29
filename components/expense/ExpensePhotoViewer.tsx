import { useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { ChevronLeft, ChevronRight, ExternalLink, ImageIcon, X } from "lucide-react-native";

import { ExpensePhotoThumb, useExpensePhotoUrl } from "@/components/expense/ExpensePhotoThumb";
import { logError } from "@/lib/errors";
import { toast } from "@/lib/toast";
import type { ExpenseAttachment } from "@/shared/types/expense";
import { useTheme } from "@/theme/ThemeProvider";
import { useSurfaces } from "@/theme/surfaces";

/** The tapped photo, large, inside the same sheet (no nested modal). */
function ExpandedPhoto({
  attachment,
  index,
  count,
  onPrev,
  onNext,
  onClose,
  footer,
}: {
  attachment: ExpenseAttachment;
  index: number;
  count: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  footer?: ReactNode;
}) {
  const { theme } = useTheme();
  const url = useExpensePhotoUrl(attachment.path);
  const ratio = attachment.width && attachment.height ? attachment.width / attachment.height : 3 / 4;

  const openFull = () => {
    if (!url || url === "failed") return;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    Linking.openURL(url).catch((error) => {
      logError("expenseAttachments.openFull", error);
      toast.error("Couldn't open the photo.");
    });
  };

  const iconButton = (onPress: () => void, label: string, icon: ReactNode, disabled = false) => (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        styles.iconButton,
        { backgroundColor: theme.colors.background, borderColor: theme.colors.border, opacity: disabled ? 0.4 : 1 },
      ]}
    >
      {icon}
    </Pressable>
  );

  return (
    <View style={{ gap: 8 }}>
      <View
        style={[
          styles.expandedFrame,
          { borderRadius: theme.radius.lg, borderColor: theme.colors.border, backgroundColor: theme.colors.muted },
        ]}
      >
        {url === "failed" ? (
          <View style={[styles.expandedFallback, { aspectRatio: ratio }]}>
            <Text style={{ color: theme.colors.mutedForeground, fontSize: theme.typography.sm }}>
              Couldn't load the photo. It will show when you're back online.
            </Text>
          </View>
        ) : (
          <Image
            source={url ? { uri: url, cacheKey: attachment.path } : undefined}
            style={[styles.expandedImage, { aspectRatio: ratio }]}
            contentFit="contain"
            transition={150}
            accessibilityLabel={`Receipt photo ${index + 1} of ${count}`}
            accessible
          />
        )}
        <View style={styles.expandedClose}>
          {iconButton(onClose, "Close photo", <X size={16} color={theme.colors.foreground} />)}
        </View>
      </View>
      <View style={styles.expandedBar}>
        {iconButton(onPrev, "Previous photo", <ChevronLeft size={16} color={theme.colors.foreground} />, count < 2)}
        <Text style={{ color: theme.colors.mutedForeground, fontSize: theme.typography.xs, fontWeight: "600" }}>
          {index + 1} of {count}
        </Text>
        {iconButton(onNext, "Next photo", <ChevronRight size={16} color={theme.colors.foreground} />, count < 2)}
        <View style={{ flex: 1 }} />
        <Pressable
          onPress={openFull}
          disabled={!url || url === "failed"}
          accessibilityRole="link"
          accessibilityLabel="Open full size"
          style={styles.linkRow}
        >
          <ExternalLink size={14} color={theme.colors.primary} />
          <Text style={{ color: theme.colors.primary, fontSize: theme.typography.xs, fontWeight: "700" }}>Full size</Text>
        </Pressable>
      </View>
      {footer}
    </View>
  );
}

/**
 * Read-only receipt photos for a saved expense (SPENDLY-803): a thumbnail
 * strip; tapping one shows it large in place, with previous/next and a
 * full-size link. Renders nothing when the expense has no photos.
 */
export function ExpensePhotoViewer({
  attachments,
  title = "Receipt photos",
  action,
}: {
  attachments: readonly ExpenseAttachment[];
  title?: string;
  /** Optional link shown beside the title, e.g. "See all photos". */
  action?: { label: string; onPress: () => void };
}) {
  const { theme } = useTheme();
  const surfaces = useSurfaces();
  const [open, setOpen] = useState<number | null>(null);
  if (attachments.length === 0) return null;
  const count = attachments.length;
  const current = open !== null && open < count ? open : null;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: surfaces.tile, borderColor: theme.colors.border, borderRadius: theme.radius.lg },
      ]}
    >
      <View style={styles.header}>
        <ImageIcon size={15} color={theme.colors.mutedForeground} />
        <Text style={[styles.title, { color: theme.colors.mutedForeground }]}>
          {title.toUpperCase()} · {count}
        </Text>
        <View style={{ flex: 1 }} />
        {action ? (
          <Pressable onPress={action.onPress} accessibilityRole="link" hitSlop={8}>
            <Text style={{ color: theme.colors.primary, fontSize: theme.typography.xs, fontWeight: "700" }}>
              {action.label}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {current !== null ? (
        <ExpandedPhoto
          attachment={attachments[current]}
          index={current}
          count={count}
          onPrev={() => setOpen((current - 1 + count) % count)}
          onNext={() => setOpen((current + 1) % count)}
          onClose={() => setOpen(null)}
        />
      ) : null}

      <View style={styles.strip}>
        {attachments.map((a, i) => (
          <ExpensePhotoThumb
            key={a.id}
            attachment={a}
            size={72}
            label={`Open receipt photo ${i + 1} of ${count}`}
            selected={current === i}
            onPress={() => setOpen(current === i ? null : i)}
          />
        ))}
      </View>
    </View>
  );
}

export { ExpandedPhoto };

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 14, gap: 12 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 12, fontWeight: "700", letterSpacing: 0.4 },
  strip: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  expandedFrame: { borderWidth: 1, overflow: "hidden", alignItems: "center" },
  expandedImage: { width: "100%", maxHeight: 520 },
  expandedFallback: { width: "100%", alignItems: "center", justifyContent: "center", padding: 16 },
  expandedClose: { position: "absolute", top: 8, right: 8 },
  expandedBar: { flexDirection: "row", alignItems: "center", gap: 10 },
  iconButton: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  linkRow: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
});
