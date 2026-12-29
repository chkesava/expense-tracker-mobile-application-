import { useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { useRouter, type Href } from "expo-router";
import { Camera } from "lucide-react-native";

import { Amount } from "@/components/common/Amount";
import { EmptyState } from "@/components/common/EmptyState";
import { ExpensePhotoThumb } from "@/components/expense/ExpensePhotoThumb";
import { ExpandedPhoto } from "@/components/expense/ExpensePhotoViewer";
import { Button } from "@/components/ui/Button";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import { useExpenses } from "@/hooks/useExpenses";
import { collectExpensePhotos, type ExpensePhotoItem } from "@/shared/utils/expenseAttachments";
import { signedCurrencyPrefix } from "@/shared/utils/formatCurrency";
import { transactionHref } from "@/shared/utils/transactionRef";
import { useTheme } from "@/theme/ThemeProvider";
import { useSurfaces } from "@/theme/surfaces";

const PAGE = 24;
const MIN_TILE = 104;
const GAP = 10;

function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month || "Undated";
  return new Date(y, m - 1, 1).toLocaleString(undefined, { month: "long", year: "numeric" });
}

const keyOf = (it: ExpensePhotoItem) => `${it.expenseId}/${it.attachment.id}`;

/**
 * Money → Journal → Photos (SPENDLY-803): every receipt photo on the expenses
 * the journal has loaded, newest first, grouped by month. Tapping a photo
 * shows it large with its expense and a link to the transaction. It reads the
 * same `useExpenses` list as the journal (no listener of its own), so older
 * months appear through the same Load older / Load all as the journal.
 */
export function ReceiptPhotosGallery() {
  const { theme } = useTheme();
  const surfaces = useSurfaces();
  const router = useRouter();
  const currency = useDisplayCurrency();
  const { expenses, loading, hasMore, isFetchingMore, loadMore, loadAll } = useExpenses();
  const items = useMemo(() => collectExpensePhotos(expenses), [expenses]);
  const [shown, setShown] = useState(PAGE);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [width, setWidth] = useState(0);

  const columns = Math.max(2, Math.floor((width + GAP) / (MIN_TILE + GAP)));
  const tile = width > 0 ? Math.floor((width - GAP * (columns - 1)) / columns) : MIN_TILE;

  const visible = items.slice(0, shown);
  const groups = useMemo(() => {
    const out: { month: string; items: ExpensePhotoItem[] }[] = [];
    for (const it of visible) {
      const last = out[out.length - 1];
      if (last && last.month === it.month) last.items.push(it);
      else out.push({ month: it.month, items: [it] });
    }
    return out;
  }, [visible]);

  const openIndex = openKey ? items.findIndex((it) => keyOf(it) === openKey) : -1;
  const open = openIndex >= 0 ? items[openIndex] : null;
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const meta = { color: theme.colors.mutedForeground, fontSize: theme.typography.xs };

  const loadMoreControls = hasMore ? (
    <View style={[styles.more, { borderColor: theme.colors.border }]}>
      <Text style={meta}>
        Showing photos from the expenses loaded so far. Older months may have more.
      </Text>
      <View style={styles.moreButtons}>
        <Button variant="outline" size="sm" loading={isFetchingMore} onPress={() => void loadMore()}>
          Load older
        </Button>
        <Button variant="ghost" size="sm" disabled={isFetchingMore} onPress={() => void loadAll()}>
          Load all
        </Button>
      </View>
    </View>
  ) : null;

  if (loading && expenses.length === 0) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  if (items.length === 0) {
    return (
      <View style={{ gap: 12 }}>
        <EmptyState
          compact
          icon={<Camera size={28} color={theme.colors.primary} />}
          title="No receipt photos yet"
          description="Add a photo when you log or edit an expense, and every receipt will be here in one place."
        />
        {loadMoreControls}
      </View>
    );
  }

  return (
    <View style={{ gap: 16 }} onLayout={onLayout}>
      <Text style={meta}>
        {items.length} photo{items.length === 1 ? "" : "s"} across{" "}
        {new Set(items.map((it) => it.expenseId)).size} expense
        {new Set(items.map((it) => it.expenseId)).size === 1 ? "" : "s"}
      </Text>

      {open ? (
        <View
          style={[
            styles.openCard,
            { backgroundColor: surfaces.tile, borderColor: theme.colors.border, borderRadius: theme.radius.lg },
          ]}
        >
          <ExpandedPhoto
            attachment={open.attachment}
            index={openIndex}
            count={items.length}
            onPrev={() => setOpenKey(keyOf(items[(openIndex - 1 + items.length) % items.length]))}
            onNext={() => setOpenKey(keyOf(items[(openIndex + 1) % items.length]))}
            onClose={() => setOpenKey(null)}
            footer={
              <View style={styles.openFooter}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: theme.typography.sm }} numberOfLines={1}>
                    {open.label}
                  </Text>
                  <Text style={meta}>{open.date}</Text>
                </View>
                <Amount
                  value={open.amount}
                  currency={currency}
                  prefix={signedCurrencyPrefix("-", currency)}
                  ghostable
                  style={{ color: theme.colors.destructive, fontWeight: "800", fontSize: theme.typography.md }}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() =>
                    router.push(transactionHref({ kind: "expense", id: open.expenseId }, open.accountId) as Href)
                  }
                >
                  Open transaction
                </Button>
              </View>
            }
          />
        </View>
      ) : null}

      {groups.map((group) => (
        <View key={group.month} style={{ gap: 8 }}>
          <Text style={[styles.monthTitle, { color: theme.colors.mutedForeground }]}>
            {monthTitle(group.month).toUpperCase()}
          </Text>
          <View style={[styles.grid, { gap: GAP }]}>
            {group.items.map((it) => (
              <View key={keyOf(it)} style={{ width: tile, gap: 4 }}>
                <ExpensePhotoThumb
                  attachment={it.attachment}
                  size={tile}
                  label={`Receipt for ${it.label}, ${it.date}`}
                  selected={openKey === keyOf(it)}
                  onPress={() => setOpenKey(openKey === keyOf(it) ? null : keyOf(it))}
                />
                <Text style={{ color: theme.colors.foreground, fontSize: theme.typography.xs, fontWeight: "600" }} numberOfLines={1}>
                  {it.label}
                </Text>
                <Amount
                  value={it.amount}
                  currency={currency}
                  ghostable
                  style={{ color: theme.colors.mutedForeground, fontSize: theme.typography.xs }}
                />
              </View>
            ))}
          </View>
        </View>
      ))}

      {shown < items.length ? (
        <Button variant="outline" onPress={() => setShown((n) => n + PAGE)}>
          Show more photos ({items.length - shown} left)
        </Button>
      ) : null}

      {loadMoreControls}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { paddingVertical: 48, alignItems: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  monthTitle: { fontSize: 12, fontWeight: "700", letterSpacing: 0.4 },
  openCard: { borderWidth: 1, padding: 12 },
  openFooter: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
  more: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 8 },
  moreButtons: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
});
