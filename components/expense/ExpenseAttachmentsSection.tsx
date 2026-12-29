import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { AlertCircle, Camera, ImagePlus, Undo2, X } from "lucide-react-native";

import { Button } from "@/components/ui/Button";
import { friendlyErrorMessage, logError } from "@/lib/errors";
import {
  ExpenseAttachmentError,
  expensePhotoUrl,
  pickExpensePhotos,
  prepareExpensePhoto,
  type DraftStatus,
  type ExpensePhotoDraft,
} from "@/services/ledger/expenseAttachmentStore";
import type { ExpenseAttachment } from "@/shared/types/expense";
import { EXPENSE_ATTACHMENT_MAX, remainingAttachmentSlots } from "@/shared/utils/expenseAttachments";
import { useTheme } from "@/theme/ThemeProvider";
import { space } from "@/theme/tokens";

/** A new photo in the form, plus where its upload stands. */
export type PhotoDraftState = ExpensePhotoDraft & { status?: DraftStatus; message?: string };

const THUMB = 84;

function SavedThumb({ attachment, index }: { attachment: ExpenseAttachment; index: number }) {
  const { theme } = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setUri(null);
    setFailed(false);
    expensePhotoUrl(attachment.path)
      .then((u) => !cancelled && setUri(u))
      .catch((error) => {
        logError("expenseAttachments.url", error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attachment.path]);
  if (failed) {
    return (
      <View style={[styles.thumbFallback, { backgroundColor: theme.colors.muted }]}>
        <AlertCircle size={18} color={theme.colors.mutedForeground} />
        <Text style={[styles.thumbFallbackText, { color: theme.colors.mutedForeground }]}>Offline</Text>
      </View>
    );
  }
  return (
    <Image
      source={uri ? { uri, cacheKey: attachment.path } : undefined}
      style={[styles.thumbImage, { backgroundColor: theme.colors.muted }]}
      contentFit="cover"
      accessibilityLabel={`Saved receipt photo ${index + 1}`}
      accessible
    />
  );
}

/**
 * Receipt photos on the expense form (SPENDLY-803). Saved photos and newly
 * picked ones are shown apart: a saved photo marked for removal stays visible,
 * dimmed, with Undo, until the expense is saved; a new photo carries a "New"
 * badge and its upload state. Nothing uploads or deletes from here — the form
 * does that on Save, so Cancel never changes stored photos.
 */
export function ExpenseAttachmentsSection({
  saved,
  removedIds,
  drafts,
  available,
  disabled,
  error,
  onAddDrafts,
  onRemoveDraft,
  onToggleSaved,
  onError,
}: {
  saved: readonly ExpenseAttachment[];
  removedIds: readonly string[];
  drafts: readonly PhotoDraftState[];
  /** False when photo storage isn't configured (test builds). */
  available: boolean;
  disabled: boolean;
  error: string | null;
  onAddDrafts: (drafts: ExpensePhotoDraft[]) => void;
  onRemoveDraft: (id: string) => void;
  onToggleSaved: (id: string) => void;
  onError: (message: string | null) => void;
}) {
  const { theme } = useTheme();
  const [preparing, setPreparing] = useState(false);
  const keptSaved = saved.filter((a) => !removedIds.includes(a.id)).length;
  const slots = remainingAttachmentSlots(keptSaved, drafts.length);
  const busy = disabled || preparing;

  const meta = {
    color: theme.colors.mutedForeground,
    fontFamily: theme.fontFamily.regular,
    fontSize: theme.typography.xs,
  };

  const choose = async (source: "library" | "camera") => {
    if (busy || slots <= 0) return;
    onError(null);
    try {
      const { photos, skipped } = await pickExpensePhotos(source, slots);
      if (photos.length === 0) return;
      setPreparing(true);
      const prepared: ExpensePhotoDraft[] = [];
      let firstFailure: string | null = null;
      for (const photo of photos) {
        try {
          prepared.push(await prepareExpensePhoto(photo));
        } catch (e) {
          if (!(e instanceof ExpenseAttachmentError)) logError("expenseAttachments.prepare", e);
          firstFailure ??= friendlyErrorMessage(e, "Couldn't use that photo.");
        }
      }
      if (prepared.length) onAddDrafts(prepared);
      if (firstFailure) onError(firstFailure);
      else if (skipped > 0) onError(`${skipped} file${skipped === 1 ? " was" : "s were"} skipped: only JPEG, PNG, WebP or HEIC photos can be attached.`);
    } catch (e) {
      if (e instanceof ExpenseAttachmentError) onError(e.message);
      else {
        logError("expenseAttachments.pick", e);
        onError(friendlyErrorMessage(e, "Couldn't open your photos."));
      }
    } finally {
      setPreparing(false);
    }
  };

  const hasAny = saved.length > 0 || drafts.length > 0;

  return (
    <View style={{ gap: space.xs + 2 }}>
      <Text style={{ fontSize: theme.typography.xs, fontWeight: "600", color: theme.colors.mutedForeground }}>
        RECEIPT PHOTOS (OPTIONAL)
      </Text>

      {hasAny ? (
        <View style={styles.thumbRow}>
          {saved.map((a, i) => {
            const removed = removedIds.includes(a.id);
            return (
              <View
                key={a.id}
                style={[styles.thumb, { borderColor: theme.colors.border, borderRadius: theme.radius.md }]}
              >
                <View style={{ opacity: removed ? 0.35 : 1 }}>
                  <SavedThumb attachment={a} index={i} />
                </View>
                {removed ? (
                  <View style={styles.thumbOverlay} pointerEvents="none">
                    <Text style={[styles.badgeText, { color: theme.colors.destructive }]}>Removing</Text>
                  </View>
                ) : null}
                <Pressable
                  onPress={() => onToggleSaved(a.id)}
                  disabled={disabled}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={removed ? `Keep saved photo ${i + 1}` : `Remove saved photo ${i + 1}`}
                  style={[styles.corner, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}
                >
                  {removed ? (
                    <Undo2 size={14} color={theme.colors.foreground} />
                  ) : (
                    <X size={14} color={theme.colors.foreground} />
                  )}
                </Pressable>
              </View>
            );
          })}

          {drafts.map((d, i) => (
            <View
              key={d.id}
              style={[
                styles.thumb,
                {
                  borderColor: d.status === "failed" ? theme.colors.destructive : theme.colors.primary,
                  borderRadius: theme.radius.md,
                },
              ]}
            >
              <Image
                source={{ uri: d.uri }}
                style={[styles.thumbImage, { backgroundColor: theme.colors.muted }]}
                contentFit="cover"
                accessibilityLabel={`New receipt photo ${i + 1}`}
                accessible
              />
              <View style={[styles.badge, { backgroundColor: d.status === "failed" ? theme.colors.destructive : theme.colors.primary }]}>
                <Text
                  style={[
                    styles.badgeText,
                    { color: d.status === "failed" ? theme.colors.destructiveForeground : theme.colors.primaryForeground },
                  ]}
                >
                  {d.status === "failed" ? "Not uploaded" : d.status === "done" ? "Saved" : "New"}
                </Text>
              </View>
              {d.status === "uploading" ? (
                <View style={[styles.thumbOverlay, { backgroundColor: "rgba(0,0,0,0.35)" }]}>
                  <ActivityIndicator color="#fff" />
                </View>
              ) : null}
              {d.status !== "uploading" && d.status !== "done" ? (
                <Pressable
                  onPress={() => onRemoveDraft(d.id)}
                  disabled={disabled}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove new photo ${i + 1}`}
                  style={[styles.corner, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}
                >
                  <X size={14} color={theme.colors.foreground} />
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {preparing ? (
        <Text style={meta} accessibilityLiveRegion="polite">
          Preparing photo…
        </Text>
      ) : null}
      {error ? (
        <Text style={[meta, { color: theme.colors.destructive }]} accessibilityLiveRegion="assertive">
          {error}
        </Text>
      ) : null}

      {available ? (
        <View style={styles.actions}>
          <Button
            variant="outline"
            size="sm"
            onPress={() => void choose("library")}
            disabled={busy || slots <= 0}
            loading={preparing}
            accessibilityLabel="Choose receipt photo from gallery"
          >
            <ImagePlus size={15} color={theme.colors.foreground} />
            <Text style={[styles.actionText, { color: theme.colors.foreground }]}>Choose from gallery</Text>
          </Button>
          {Platform.OS !== "web" ? (
            <Button
              variant="outline"
              size="sm"
              onPress={() => void choose("camera")}
              disabled={busy || slots <= 0}
              accessibilityLabel="Take receipt photo"
            >
              <Camera size={15} color={theme.colors.foreground} />
              <Text style={[styles.actionText, { color: theme.colors.foreground }]}>Take photo</Text>
            </Button>
          ) : null}
        </View>
      ) : (
        <Text style={meta}>Photo attachments aren't available in this build.</Text>
      )}

      <Text style={meta}>
        {slots <= 0
          ? `That's the limit of ${EXPENSE_ATTACHMENT_MAX} photos.`
          : `Up to ${EXPENSE_ATTACHMENT_MAX} photos, private to you. Resized to 1600 px; uploaded when you save.`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  thumbRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 6 },
  thumb: { width: THUMB, height: THUMB, borderWidth: 1, overflow: "visible" },
  thumbImage: { width: THUMB - 2, height: THUMB - 2, borderRadius: 8 },
  thumbFallback: { width: THUMB - 2, height: THUMB - 2, borderRadius: 8, alignItems: "center", justifyContent: "center", gap: 2 },
  thumbFallbackText: { fontSize: 10, fontWeight: "600" },
  thumbOverlay: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  corner: {
    position: "absolute",
    top: -8,
    right: -8,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: { position: "absolute", left: 4, bottom: 4, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 6 },
  badgeText: { fontSize: 10, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  actionText: { fontSize: 13, fontWeight: "600" },
});
