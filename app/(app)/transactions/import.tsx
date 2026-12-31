import { useEffect, useMemo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft, FileText, Image as ImageIcon, Share2 } from "lucide-react-native";

import { EmptyState } from "@/components/common/EmptyState";
import { PageShell } from "@/components/layout/PageShell";
import { usePageListBottomPadding } from "@/components/layout/usePageListBottomPadding";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { forgetShareImport, getShareImport } from "@/lib/pendingShareImport";
import type { SharedContent } from "@/modules/share-receiver";
import { useTheme } from "@/theme/ThemeProvider";

/**
 * SPENDLY-805: the landing screen for "Share to Spendly". This story shows
 * what arrived and handles the empty and unsupported cases; SPENDLY-806..809
 * turn it into the Review Transaction flow (parse, suggest, dedupe, save).
 */
export default function ShareImportScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { shareId } = useLocalSearchParams<{ shareId?: string }>();
  const bottomPadding = usePageListBottomPadding();

  const shared = useMemo<SharedContent | null>(() => getShareImport(shareId), [shareId]);

  // The payload lives in memory only; once this screen is gone, so is it.
  useEffect(() => {
    return () => {
      if (shareId) forgetShareImport(shareId);
    };
  }, [shareId]);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/" as never);
  };

  const header = (
    <View style={styles.header}>
      <Button variant="tonal" size="icon" onPress={goBack} accessibilityLabel="Go back">
        <ArrowLeft size={20} color={theme.colors.onSecondaryContainer} />
      </Button>
      <Text style={[styles.headerTitle, { color: theme.colors.foreground, fontSize: theme.typography.lg }]}>
        Review Transaction
      </Text>
      <View style={styles.headerSpacer} />
    </View>
  );

  if (!shared) {
    return (
      <PageShell scrollable={false} layout="readable">
        {header}
        <EmptyState
          icon={<Share2 size={28} color={theme.colors.primary} />}
          title="Nothing to import"
          description="Share a UPI payment receipt from Google Pay, PhonePe, Paytm or BHIM and choose Spendly to review it here."
          primaryAction={{ label: "Back", onPress: goBack }}
        />
      </PageShell>
    );
  }

  return (
    <PageShell scrollable={false} layout="readable">
      {header}
      <ScrollView contentContainerStyle={{ paddingBottom: bottomPadding, gap: 12 }} keyboardShouldPersistTaps="handled">
        {shared.text ? (
          <Card title="Shared text" icon={<FileText size={18} color={theme.colors.primary} />}>
            {shared.subject ? (
              <Text style={[styles.subject, { color: theme.colors.foreground, fontSize: theme.typography.sm }]}>
                {shared.subject}
              </Text>
            ) : null}
            <Text selectable style={[styles.body, { color: theme.colors.mutedForeground, fontSize: theme.typography.sm }]}>
              {shared.text}
            </Text>
          </Card>
        ) : null}

        {shared.files.length > 0 ? (
          <Card title={shared.files.length === 1 ? "Shared file" : "Shared files"} icon={<ImageIcon size={18} color={theme.colors.primary} />}>
            {shared.files.map((file) => (
              <View key={file.uri} style={styles.fileRow}>
                <Text numberOfLines={1} style={[styles.fileName, { color: theme.colors.foreground, fontSize: theme.typography.sm }]}>
                  {file.name}
                </Text>
                <Text style={[{ color: theme.colors.mutedForeground, fontSize: theme.typography.xs }]}>
                  {file.mimeType} · {formatBytes(file.size)}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}

        <Text style={[styles.note, { color: theme.colors.mutedForeground, fontSize: theme.typography.xs }]}>
          Nothing is saved yet. Transaction extraction and saving arrive in the next stories of SPENDLY-804.
        </Text>
      </ScrollView>
    </PageShell>
  );
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  headerSpacer: { width: 48 },
  headerTitle: { fontWeight: "800" },
  subject: { fontWeight: "700", marginBottom: 6 },
  body: { lineHeight: 20 },
  fileRow: { paddingVertical: 6, gap: 2 },
  fileName: { fontWeight: "600" },
  note: { textAlign: "center", paddingHorizontal: 12 },
});
