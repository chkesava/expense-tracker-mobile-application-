import { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  InteractionManager,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { friendlyErrorMessage, logError } from "@/lib/errors";
import { haptic } from "@/lib/haptics";
import { sampleScrollFps } from "@/lib/perf";
import {
  Calendar,
  ArrowDownLeft,
  Edit3,
  FileText,
  LayoutGrid,
  Plus,
  ScanLine,
  Tag,
  Trash2,
  Wallet,
} from "lucide-react-native";

import { Amount } from "@/components/common/Amount";
import { FinancialAmount } from "@/components/dashboard/FinancialAmount";
import { signedCurrencyPrefix } from "@/shared/utils/formatCurrency";
import { ExpensePhotoViewer } from "@/components/expense/ExpensePhotoViewer";
import { useLedgerState } from "@/hooks/useLedgerState";
import { normalizeExpenseAttachments } from "@/shared/utils/expenseAttachments";
import { PageListStateScroll } from "@/components/layout/PageListStateScroll";
import { usePageListBottomPadding } from "@/components/layout/usePageListBottomPadding";
import { EmptyState } from "@/components/common/EmptyState";
import { Modal } from "@/components/common/Modal";
import {
  SwipeableRow,
  closeOpenSwipeableRow,
} from "@/components/common/SwipeableRow";
import { AssignToSpaceModal } from "@/components/spaces/AssignToSpaceModal";
import { JournalRelatedRecords } from "@/components/ledger/JournalRelatedRecords";
import { JournalTransactionAudit } from "@/components/ledger/JournalTransactionAudit";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useSpaces } from "@/hooks/useSpaces";
import { useAccountPayments } from "@/hooks/useAccountPayments";
import { useAccountEntries } from "@/hooks/useAccountEntries";
import { toast } from "@/lib/toast";
import { writeSavedMessage } from "@/lib/firestoreWrite";
import { useAuth } from "@/providers/AuthProvider";
import { useSettings } from "@/providers/SettingsProvider";
import {
  softDeleteExpense,
  softDeleteIncome,
} from "@/services/ledger/mutateLedgerTransaction";
import { getCategoryIcon } from "@/shared/data/categoryTaxonomy";
import type { Account, Expense, Income } from "@/shared/types/expense";
import {
  postingSortMs,
  resolveActivityClockTime,
} from "@/shared/utils/activityDisplay";
import { findJournalRelatedRecords } from "@/shared/utils/journalRelatedRecords";
import { formatDateKey } from "@/shared/utils/dates";
import { formatDayHeading } from "@/shared/utils/dateDisplay";
import { useTheme } from "@/theme/ThemeProvider";
import { useSurfaces, withAlpha } from "@/theme/surfaces";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";

export interface ExpenseListProps {
  expenses: Expense[];
  incomes?: Income[];
  accounts?: Account[];
  onAddExpense?: () => void;
  onEditExpense?: (expense: Expense) => void;
  onEditIncome?: (income: Income) => void;
  showMonthSummary?: boolean;
  /**
   * SPENDLY-111 — cumulative net cash flow per activity id, for the Journal.
   * Deliberately not called a balance: it is movement across the rows in view,
   * not an account balance (see `journalRunningBalance.ts`). Omit it to hide
   * the column, which is what happens while the ledger is still truncated.
   */
  cashFlowById?: Map<string, number>;
  refreshing?: boolean;
  onRefresh?: () => void;
  listHeader?: React.ReactNode;
  emptyState?: React.ReactNode;
  /**
   * SPENDLY-410: Callback when end of list is reached during scroll. Fires at
   * most once per user drag (SPENDLY-490): a list shorter than the screen
   * reports "end reached" after every data change, which used to chain-load
   * the entire ledger without the user scrolling at all.
   */
  onEndReached?: () => void;
  /** SPENDLY-410: Threshold for onEndReached (default 0.3) */
  onEndReachedThreshold?: number;
  /** SPENDLY-410: True if more historical pages exist */
  hasMore?: boolean;
  /** SPENDLY-410: True while fetching the next page */
  isFetchingMore?: boolean;
  /** SPENDLY-410: Explicit trigger to load older transactions */
  onLoadMore?: () => void;
}

type CombinedTransaction =
  | { kind: "expense"; data: Expense; date: string; id: string }
  | { kind: "income"; data: Income; date: string; id: string };

type LedgerListItem =
  | {
      type: "header";
      id: string;
      title: string;
      dayTotal: number;
    }
  | {
      type: "tx";
      id: string;
      item: CombinedTransaction;
      isFirst: boolean;
      isLast: boolean;
    };

function extractListItemKey(item: LedgerListItem) {
  return item.id;
}

function getListItemType(item: LedgerListItem) {
  return item.type;
}

export function ExpenseList({
  expenses,
  incomes = [],
  accounts = [],
  onAddExpense,
  onEditExpense,
  onEditIncome,
  showMonthSummary = true,
  cashFlowById,
  refreshing,
  onRefresh,
  listHeader,
  emptyState,
  onEndReached,
  onEndReachedThreshold,
  hasMore,
  isFetchingMore,
  onLoadMore,
}: ExpenseListProps) {
  const router = useRouter();
  const { theme } = useTheme();
  const surfaces = useSurfaces();
  const listBottomPadding = usePageListBottomPadding();
  const { user } = useAuth();
  const uid = user?.uid;
  const { settings } = useSettings();
  const isCompact = settings.compactListMode;
  const displayCurrency = useDisplayCurrency();
  const { spaces, removeExpenseFromSpace } = useSpaces();
  // SPENDLY-110: related-record context for the detail sheet. Both are already
  // loaded by the shell's deferred account listeners, so this adds no reads.
  const { payments } = useAccountPayments();
  const { entries } = useAccountEntries();

  const [selectedTx, setSelectedTx] = useState<CombinedTransaction | null>(null);
  const { setLedgerTab, setExpensesTab } = useLedgerState();
  const [swipeCloseSignal, setSwipeCloseSignal] = useState(0);
  const deletingIdsRef = useRef(new Set<string>());

  // Multi-select exists only to bulk-assign expenses to a Space.
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<Set<string>>(
    () => new Set()
  );
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const isSelecting = selectedExpenseIds.size > 0;

  const toggleExpenseSelection = useCallback((expenseId: string) => {
    setSelectedExpenseIds((prev) => {
      const next = new Set(prev);
      if (next.has(expenseId)) next.delete(expenseId);
      else next.add(expenseId);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedExpenseIds(new Set());
  }, []);

  const draggedSinceEndReachedRef = useRef(false);
  const handleEndReached = useCallback(() => {
    if (!draggedSinceEndReachedRef.current) return;
    draggedSinceEndReachedRef.current = false;
    onEndReached?.();
  }, [onEndReached]);

  const handleScrollBeginDrag = useCallback(() => {
    draggedSinceEndReachedRef.current = true;
    closeOpenSwipeableRow();
    setSwipeCloseSignal((n) => n + 1);
    sampleScrollFps("ledger");
  }, []);

  // Account map by ID
  const accountMap = useMemo(() => {
    const map = new Map<string, Account>();
    accounts.forEach((a) => map.set(a.id, a));
    return map;
  }, [accounts]);

  // Combined & sorted chronologically
  const combinedTransactions = useMemo<CombinedTransaction[]>(() => {
    const list: CombinedTransaction[] = [];
    expenses.forEach((e) => {
      if (e.id) {
        list.push({ kind: "expense", data: e, date: e.date, id: e.id });
      }
    });
    incomes.forEach((i) => {
      if (i.id) {
        list.push({ kind: "income", data: i, date: i.date, id: i.id });
      }
    });

    return list.sort((a, b) => {
      const diff =
        postingSortMs(b.date, b.data.time, b.data.createdAt) -
        postingSortMs(a.date, a.data.time, a.data.createdAt);
      if (diff !== 0) return diff;
      return b.id.localeCompare(a.id);
    });
  }, [expenses, incomes]);

  // Total summary metrics
  const totals = useMemo(() => {
    const totalSpent = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
    const totalIncome = incomes.reduce((sum, i) => sum + (i.amount || 0), 0);
    const net = totalIncome - totalSpent;
    return { totalSpent, totalIncome, net };
  }, [expenses, incomes]);

  // Group by Date key
  const groupedByDay = useMemo(() => {
    const groups: { [dateKey: string]: CombinedTransaction[] } = {};
    const todayStr = formatDateKey(new Date(), settings.timezone);
    const yDate = new Date();
    yDate.setDate(yDate.getDate() - 1);
    const yesterdayStr = formatDateKey(yDate, settings.timezone);

    combinedTransactions.forEach((tx) => {
      const dateKey = tx.date || "Unknown Date";
      if (!groups[dateKey]) groups[dateKey] = [];
      groups[dateKey].push(tx);
    });

    return { groups, todayStr, yesterdayStr };
  }, [combinedTransactions, settings.timezone]);

  const formatHeaderDate = useCallback(
    (dateKey: string) => {
      if (dateKey === groupedByDay.todayStr) return "Today";
      if (dateKey === groupedByDay.yesterdayStr) return "Yesterday";
      return formatDayHeading(dateKey, settings.dateFormat);
    },
    [groupedByDay.todayStr, groupedByDay.yesterdayStr, settings.dateFormat]
  );

  const handleDelete = useCallback(
    async (target: CombinedTransaction, reason?: string) => {
      const docId = target.id?.trim();
      if (!uid) {
        toast.error("Not authenticated");
        return;
      }
      if (!docId) {
        toast.error("Cannot delete — missing transaction id");
        return;
      }
      if (deletingIdsRef.current.has(docId)) return;
      deletingIdsRef.current.add(docId);

      try {
        const options = {
          lockPastMonths: settings.lockPastMonths,
          timezone: settings.timezone,
          // SPENDLY-110: `reason` has always been plumbed through to the audit
          // event but no caller ever set it, so the trail could not explain
          // itself. An empty string stays undefined — a blank reason is worse
          // than none, because it looks like one was given.
          reason: reason?.trim() || undefined,
        };
        const { outcome } =
          target.kind === "expense"
            ? await softDeleteExpense(uid, docId, options)
            : await softDeleteIncome(uid, docId, options);
        setSelectedTx(null);
        setDeleteReason("");
        void haptic.delete();

        toast.success(
          writeSavedMessage(
            outcome,
            `${target.kind === "expense" ? "Expense" : "Income"} deleted`
          )
        );
      } catch (err) {
        logError("expenseList.deleteTransaction", err);
        toast.error(friendlyErrorMessage(err, "Failed to delete transaction"));
      } finally {
        deletingIdsRef.current.delete(docId);
      }
    },
    [uid, settings.lockPastMonths, settings.timezone]
  );

  const openEditFromRow = useCallback(
    (target: CombinedTransaction) => {
      // Prefer the list row id (from Firestore doc id) over any field on the payload.
      if (target.kind === "expense") {
        onEditExpense?.({ ...target.data, id: target.id });
      } else {
        onEditIncome?.({ ...target.data, id: target.id });
      }
    },
    [onEditExpense, onEditIncome]
  );

  const openEditAfterDetailClose = useCallback(
    (target: CombinedTransaction) => {
      // Closing one RN Modal and opening another in the same tick often drops
      // the second sheet on Android — wait until the detail sheet finishes.
      setSelectedTx(null);
      InteractionManager.runAfterInteractions(() => {
        setTimeout(() => openEditFromRow(target), 50);
      });
    },
    [openEditFromRow]
  );

  const sections = useMemo(
    () =>
      Object.keys(groupedByDay.groups).map((dateKey) => ({
        title: dateKey,
        data: groupedByDay.groups[dateKey],
      })),
    [groupedByDay]
  );

  const listData = useMemo(() => {
    const rows: LedgerListItem[] = [];
    for (const section of sections) {
      const dayTotal = section.data.reduce((sum, item) => {
        return item.kind === "expense"
          ? sum - item.data.amount
          : sum + item.data.amount;
      }, 0);
      rows.push({
        type: "header",
        id: `header-${section.title}`,
        title: section.title,
        dayTotal,
      });
      section.data.forEach((item, index) => {
        rows.push({
          type: "tx",
          id: `${item.kind}-${item.id}`,
          item,
          isFirst: index === 0,
          isLast: index === section.data.length - 1,
        });
      });
    }
    return rows;
  }, [sections]);

  const stickyHeaderIndices = useMemo(
    () =>
      listData
        .map((row, index) => (row.type === "header" ? index : -1))
        .filter((index) => index >= 0),
    [listData]
  );

  const renderTxRow = useCallback(
    (
      item: CombinedTransaction,
      isFirstInSection: boolean,
      isLastInSection: boolean
    ) => {
    const isExpense = item.kind === "expense";
    const cashFlow = cashFlowById?.get(item.id);
    const iconChar = isExpense ? getCategoryIcon(item.data.category) : null;
    const acc = item.data.accountId ? accountMap.get(item.data.accountId) : undefined;
    const isRowSelected = Boolean(
      isExpense && item.data.id && selectedExpenseIds.has(item.data.id)
    );

    return (
      <SwipeableRow
        closeSignal={swipeCloseSignal}
        rightActions={[
          {
            icon: Edit3,
            label: "Edit",
            color: theme.colors.primary,
            onPress: () => openEditFromRow(item),
          },
          {
            icon: Trash2,
            label: "Delete",
            color: theme.colors.destructive,
            onPress: () => {
              void handleDelete(item);
            },
          },
        ]}
      >
        <Pressable
          onPress={() => {
            void haptic.selection();
            if (isSelecting && isExpense && item.data.id) {
              toggleExpenseSelection(item.data.id);
              return;
            }
            setSelectedTx(item);
          }}
          onLongPress={() => {
            if (!isExpense || !item.data.id) return;
            void haptic.impact();
            toggleExpenseSelection(item.data.id);
          }}
          android_ripple={{
            color: withAlpha(theme.colors.primary, 0.1),
            borderless: false,
          }}
          style={({ pressed }) => [
            styles.row,
            isCompact && styles.rowCompact,
            {
              backgroundColor: theme.colors.card,
              borderTopLeftRadius: isFirstInSection ? theme.radius.lg : 0,
              borderTopRightRadius: isFirstInSection ? theme.radius.lg : 0,
              borderBottomLeftRadius: isLastInSection ? theme.radius.lg : 0,
              borderBottomRightRadius: isLastInSection ? theme.radius.lg : 0,
            },
            !isLastInSection && {
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
            },
            pressed && {
              opacity: 0.9,
            },
            isRowSelected && {
              backgroundColor: withAlpha(theme.colors.primary, 0.12),
            },
          ]}
        >
          {/* Category Icon */}
          <View
            style={[
              styles.avatar,
              isCompact && styles.avatarCompact,
              {
                // SPENDLY-534: neutral tile for spending, a green wash and
                // arrow for money in — direction reads before the amount.
                backgroundColor: isExpense
                  ? surfaces.tile
                  : surfaces.wash(theme.colors.success),
              },
            ]}
          >
            {iconChar ? (
              <Text style={{ fontSize: isCompact ? 14 : 18 }} accessible={false}>
                {iconChar}
              </Text>
            ) : (
              <ArrowDownLeft
                size={isCompact ? 14 : 18}
                color={theme.colors.success}
                strokeWidth={2.4}
              />
            )}
          </View>

          {/* Details */}
          <View style={styles.rowDetails}>
            <Text
              style={[
                styles.rowTitle,
                {
                  color: theme.colors.foreground,
                  fontSize: theme.typography.sm,
                },
              ]}
              numberOfLines={1}
            >
              {isExpense
                ? item.data.note || item.data.category
                : item.data.note || item.data.source}
            </Text>

            {isCompact ? null : (
            <View style={styles.rowSub}>
              <Text
                style={[
                  styles.rowCategory,
                  {
                    color: theme.colors.mutedForeground,
                    fontSize: theme.typography.xs,
                  },
                ]}
              >
                {isExpense
                  ? `${item.data.category}${
                      item.data.subcategory ? ` › ${item.data.subcategory}` : ""
                    }`
                  : item.data.source}
              </Text>

              {acc ? (
                <View
                  style={[
                    styles.accBadge,
                    {
                      backgroundColor: surfaces.control,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <Wallet size={10} color={theme.colors.mutedForeground} />
                  <Text
                    style={[
                      styles.accBadgeText,
                      {
                        color: theme.colors.mutedForeground,
                        fontSize: 10,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {acc.name}
                  </Text>
                </View>
              ) : null}
            </View>
            )}
          </View>

          {/* Amount & Time */}
          <View style={styles.rowRight}>
            {/* SPENDLY-534: a bare "-"/"+" prefix replaced the ₹ symbol, and
                the cash-flow line ignored hidden amounts; both now go
                through FinancialAmount. */}
            <FinancialAmount
              value={item.data.amount}
              currency={displayCurrency}
              size="sm"
              weight="bold"
              sign={isExpense ? "minus" : "plus"}
              tone={isExpense ? "default" : "positive"}
              fit={false}
            />
            {cashFlow !== undefined ? (
              <FinancialAmount
                value={cashFlow}
                currency={displayCurrency}
                size="xs"
                weight="medium"
                tone="muted"
                fit={false}
                style={styles.cashFlow}
              />
            ) : null}
            {isExpense && item.data.tags && item.data.tags.length > 0 ? (
              <View style={styles.tagsPreview}>
                <Tag size={10} color={theme.colors.mutedForeground} />
                <Text
                  style={{
                    fontSize: 10,
                    color: theme.colors.mutedForeground,
                  }}
                >
                  {item.data.tags.length}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      </SwipeableRow>
    );
    },
    [
      accountMap,
      cashFlowById,
      handleDelete,
      isSelecting,
      openEditFromRow,
      selectedExpenseIds,
      swipeCloseSignal,
      displayCurrency,
      isCompact,
      surfaces,
      theme,
      toggleExpenseSelection,
    ]
  );

  const renderListItem = useCallback(
    ({ item }: { item: LedgerListItem }) => {
      if (item.type === "header") {
        return (
          <View style={[styles.dayHeader, { backgroundColor: theme.colors.background }]}>
            <Text
              style={[
                styles.dayHeaderText,
                { color: theme.colors.foreground, fontSize: theme.typography.sm },
              ]}
            >
              {formatHeaderDate(item.title)}
            </Text>
            {/* The day's net, signed, with ₹ and hidden-amount support. */}
            <FinancialAmount
              value={item.dayTotal}
              currency={displayCurrency}
              size="xs"
              weight="semibold"
              sign="auto"
              tone={item.dayTotal >= 0 ? "positive" : "muted"}
              fit={false}
              style={styles.daySubtotal}
            />
          </View>
        );
      }
      return renderTxRow(item.item, item.isFirst, item.isLast);
    },
    [formatHeaderDate, renderTxRow, displayCurrency, theme]
  );

  const selectedAcc = selectedTx?.data.accountId
    ? accountMap.get(selectedTx.data.accountId)
    : undefined;

  const selectedSpaceId =
    selectedTx?.kind === "expense" ? selectedTx.data.spaceId : null;
  const selectedSpace = selectedSpaceId
    ? spaces.find((s) => s.id === selectedSpaceId)
    : undefined;

  // SPENDLY-110: why this row is being corrected, recorded on the audit event.
  const [deleteReason, setDeleteReason] = useState("");

  // SPENDLY-110: the clock is resolved the same way every list row resolves
  // it, so the sheet never shows a time the row itself does not have.
  const selectedClock = selectedTx
    ? resolveActivityClockTime(selectedTx.data.time, selectedTx.data.createdAt)
    : undefined;

  // Read-only context. Amounts flagged `isSameMoney` are this transaction seen
  // from another side and must never be added to a total — see
  // shared/utils/journalRelatedRecords.ts.
  const selectedRelated = useMemo(
    () =>
      selectedTx
        ? findJournalRelatedRecords({
            expense:
              selectedTx.kind === "expense" ? selectedTx.data : undefined,
            income: selectedTx.kind === "income" ? selectedTx.data : undefined,
            payments,
            entries,
            nameById: (id) => spaces.find((space) => space.id === id)?.name,
          })
        : [],
    [selectedTx, payments, entries, spaces]
  );

  const renderListFooter = useCallback(() => {
    if (isFetchingMore) {
      return (
        <View style={styles.paginationFooter}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <Text
            style={[
              styles.paginationFooterText,
              { color: theme.colors.mutedForeground },
            ]}
          >
            Loading older transactions...
          </Text>
        </View>
      );
    }
    if (hasMore && onLoadMore) {
      return (
        <View style={styles.paginationFooter}>
          <Pressable
            onPress={() => {
              void haptic.selection();
              onLoadMore();
            }}
            style={[
              styles.loadMoreButton,
              {
                backgroundColor: theme.colors.card,
                borderColor: theme.colors.border,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Load older transactions"
          >
            <Text
              style={[
                styles.loadMoreButtonText,
                { color: theme.colors.primary },
              ]}
            >
              Load older transactions
            </Text>
          </Pressable>
        </View>
      );
    }
    return null;
  }, [isFetchingMore, hasMore, onLoadMore, theme]);

  return (
    <>
      {isSelecting ? (
        <View
          style={[
            styles.selectionBar,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.selectionCount,
              { color: theme.colors.foreground, fontSize: theme.typography.sm },
            ]}
          >
            {selectedExpenseIds.size} selected
          </Text>

          <View style={styles.selectionActions}>
            <Button size="sm" onPress={() => setIsAssignModalOpen(true)}>
              <Text
                style={{
                  fontWeight: "700",
                  color: theme.colors.primaryForeground,
                }}
              >
                Add to Space
              </Text>
            </Button>
            <Button size="sm" variant="outline" onPress={clearSelection}>
              <Text style={{ fontWeight: "700", color: theme.colors.foreground }}>
                Cancel
              </Text>
            </Button>
          </View>
        </View>
      ) : null}

      <FlashList
        style={styles.list}
        data={listData}
        keyExtractor={extractListItemKey}
        getItemType={getListItemType}
        stickyHeaderIndices={stickyHeaderIndices}
        showsVerticalScrollIndicator={false}
        onScrollBeginDrag={handleScrollBeginDrag}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={!!refreshing}
              onRefresh={() => {
                void haptic.impact();
                onRefresh();
              }}
              tintColor={theme.colors.primary}
              colors={[theme.colors.primary]}
              progressBackgroundColor={theme.colors.card}
            />
          ) : undefined
        }
        contentContainerStyle={{ paddingBottom: listBottomPadding }}
        ListHeaderComponent={
          <>
            {listHeader}
            {showMonthSummary ? (
              <View
                style={[
                  styles.summaryCard,
                  theme.elevation[1],
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.border,
                  },
                ]}
              >
                <View style={styles.summaryCol}>
                  <Text
                    style={[styles.summaryLabel, { color: theme.colors.mutedForeground }]}
                  >
                    Spent
                  </Text>
                  <Amount
                    value={totals.totalSpent}
                    currency={displayCurrency}
                    ghostable
                    style={{
                      fontSize: theme.typography.md,
                      fontWeight: "800",
                      color: theme.colors.destructive,
                    }}
                  />
                </View>

                <View style={[styles.summaryDivider, { backgroundColor: theme.colors.border }]} />

                <View style={styles.summaryCol}>
                  <Text
                    style={[styles.summaryLabel, { color: theme.colors.mutedForeground }]}
                  >
                    Income
                  </Text>
                  <Amount
                    value={totals.totalIncome}
                    currency={displayCurrency}
                    ghostable
                    style={{
                      fontSize: theme.typography.md,
                      fontWeight: "800",
                      color: theme.colors.success,
                    }}
                  />
                </View>

                <View style={[styles.summaryDivider, { backgroundColor: theme.colors.border }]} />

                <View style={styles.summaryCol}>
                  <Text
                    style={[styles.summaryLabel, { color: theme.colors.mutedForeground }]}
                  >
                    Net
                  </Text>
                  <Amount
                    value={totals.net}
                    currency={displayCurrency}
                    ghostable
                    style={{
                      fontSize: theme.typography.md,
                      fontWeight: "800",
                      color: totals.net >= 0 ? theme.colors.success : theme.colors.destructive,
                    }}
                  />
                </View>
              </View>
            ) : null}
          </>
        }
        ListEmptyComponent={
          emptyState ? (
            <>{emptyState}</>
          ) : (
            <EmptyState
              illustration="expenses"
              title="No Expenses Yet"
              description="Track your first expense to begin understanding your spending habits and category breakdowns."
              primaryAction={{
                label: "Add Expense",
                icon: <Plus size={16} color={theme.colors.primaryForeground} strokeWidth={2.4} />,
                onPress: () => {
                  if (onAddExpense) {
                    onAddExpense();
                  } else {
                    router.dismissTo("/dashboard");
                  }
                },
              }}
              secondaryAction={{
                label: "Scan Receipt",
                icon: <ScanLine size={16} color={theme.colors.primary} strokeWidth={2} />,
                onPress: () => {
                  router.dismissTo("/dashboard");
                },
              }}
              tip="Quick-add cash expenses in under 3 seconds using the bottom dock '+' button anytime."
            />
          )
        }
        renderItem={renderListItem}
        onEndReached={onEndReached ? handleEndReached : undefined}
        onEndReachedThreshold={onEndReachedThreshold ?? 0.3}
        ListFooterComponent={renderListFooter}
      />

      <AssignToSpaceModal
        visible={isAssignModalOpen}
        expenseIds={Array.from(selectedExpenseIds)}
        onClose={() => setIsAssignModalOpen(false)}
        onAssigned={clearSelection}
      />

      {/* Material 3 Transaction Detail Bottom Sheet */}
      <Modal
        isOpen={!!selectedTx}
        onClose={() => setSelectedTx(null)}
        title="Transaction Details"
      >
        {selectedTx ? (
          <View style={{ gap: 20 }}>
            {/* Amount & Category Hero */}
            <View style={styles.modalHeroWrap}>
              <View
                style={[
                  styles.modalIconBox,
                  {
                    backgroundColor: surfaces.wash(
                      selectedTx.kind === "expense"
                        ? theme.colors.primary
                        : theme.colors.success
                    ),
                  },
                ]}
              >
                <Text style={{ fontSize: 28 }}>
                  {selectedTx.kind === "expense"
                    ? getCategoryIcon(selectedTx.data.category)
                    : "💰"}
                </Text>
              </View>

              <Amount
                value={selectedTx.data.amount}
                currency={displayCurrency}
                prefix={signedCurrencyPrefix(
                  selectedTx.kind === "expense" ? "-" : "+",
                  displayCurrency
                )}
                ghostable
                style={{
                  fontSize: 32,
                  fontWeight: "900",
                  letterSpacing: -0.5,
                  color:
                    selectedTx.kind === "expense"
                      ? theme.colors.destructive
                      : theme.colors.success,
                }}
              />

              <Text
                style={{
                  fontSize: theme.typography.md,
                  fontWeight: "700",
                  color: theme.colors.foreground,
                  textAlign: "center",
                }}
              >
                {selectedTx.kind === "expense"
                  ? selectedTx.data.note || selectedTx.data.category
                  : selectedTx.data.note || selectedTx.data.source}
              </Text>
            </View>

            {/* Key-Value Details */}
            <View
              style={[
                styles.detailsList,
                {
                  backgroundColor: surfaces.tile,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View style={styles.detailRow}>
                <View style={styles.detailLabelRow}>
                  <Calendar size={15} color={theme.colors.mutedForeground} />
                  <Text style={[styles.detailLabel, { color: theme.colors.mutedForeground }]}>
                    Date
                  </Text>
                </View>
                <Text style={[styles.detailValue, { color: theme.colors.foreground }]}>
                  {selectedTx.date}
                  {selectedClock ? ` · ${selectedClock}` : ""}
                </Text>
              </View>

              {selectedTx.kind === "expense" ? (
                <View style={styles.detailRow}>
                  <View style={styles.detailLabelRow}>
                    <FileText size={15} color={theme.colors.mutedForeground} />
                    <Text style={[styles.detailLabel, { color: theme.colors.mutedForeground }]}>
                      Status
                    </Text>
                  </View>
                  <Text style={[styles.detailValue, { color: theme.colors.foreground }]}>
                    {selectedTx.data.isAudited ? "Audited" : "Not audited"}
                  </Text>
                </View>
              ) : null}

              <View style={styles.detailRow}>
                <View style={styles.detailLabelRow}>
                  <Tag size={15} color={theme.colors.mutedForeground} />
                  <Text style={[styles.detailLabel, { color: theme.colors.mutedForeground }]}>
                    Category
                  </Text>
                </View>
                <Text style={[styles.detailValue, { color: theme.colors.foreground }]}>
                  {selectedTx.kind === "expense"
                    ? `${selectedTx.data.category}${
                        selectedTx.data.subcategory ? ` › ${selectedTx.data.subcategory}` : ""
                      }`
                    : selectedTx.data.source}
                </Text>
              </View>

              {selectedAcc ? (
                <View style={styles.detailRow}>
                  <View style={styles.detailLabelRow}>
                    <Wallet size={15} color={theme.colors.mutedForeground} />
                    <Text style={[styles.detailLabel, { color: theme.colors.mutedForeground }]}>
                      Account
                    </Text>
                  </View>
                  <Text style={[styles.detailValue, { color: theme.colors.foreground }]}>
                    {selectedAcc.name}
                  </Text>
                </View>
              ) : null}

              {selectedTx.kind === "expense" ? (
                <View style={styles.detailRow}>
                  <View style={styles.detailLabelRow}>
                    <LayoutGrid size={15} color={theme.colors.mutedForeground} />
                    <Text style={[styles.detailLabel, { color: theme.colors.mutedForeground }]}>
                      Space
                    </Text>
                  </View>
                  <Text style={[styles.detailValue, { color: theme.colors.foreground }]}>
                    {selectedSpace?.name ?? "None"}
                  </Text>
                </View>
              ) : null}

              {selectedTx.kind === "expense" && selectedTx.data.tags && selectedTx.data.tags.length > 0 ? (
                <View style={styles.detailRow}>
                  <View style={styles.detailLabelRow}>
                    <FileText size={15} color={theme.colors.mutedForeground} />
                    <Text style={[styles.detailLabel, { color: theme.colors.mutedForeground }]}>
                      Tags
                    </Text>
                  </View>
                  <Text style={[styles.detailValue, { color: theme.colors.foreground }]}>
                    {selectedTx.data.tags.join(", ")}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* SPENDLY-803: receipt photos, read-only; edit adds/removes them. */}
            {selectedTx.kind === "expense" ? (
              <ExpensePhotoViewer
                attachments={normalizeExpenseAttachments(selectedTx.data.attachments)}
                action={{
                  label: "See all photos",
                  onPress: () => {
                    setSelectedTx(null);
                    setLedgerTab("expenses");
                    setExpensesTab("photos");
                  },
                }}
              />
            ) : null}

            <JournalRelatedRecords records={selectedRelated} />

            <JournalTransactionAudit
              kind={selectedTx.kind}
              docId={selectedTx.data.id}
              rowUpdatedAt={selectedTx.data.updatedAt}
            />

            {/* Action Buttons. The Gluestack Button root is a plain RN
                Pressable, so it still receives taps inside the sheet on
                Android (the old Reanimated pressable did not). */}
            <View style={{ gap: 10 }}>
              {selectedTx.kind === "expense" ? (
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Button
                    variant="tonal"
                    haptic={false}
                    accessibilityLabel={selectedSpace ? "Change Space" : "Add to Space"}
                    onPress={() => {
                      const tx = selectedTx;
                      if (!tx || tx.kind !== "expense" || !tx.data.id) return;
                      void haptic.selection();
                      setSelectedTx(null);
                      setSelectedExpenseIds(new Set([tx.data.id]));
                      setIsAssignModalOpen(true);
                    }}
                    style={styles.detailActionFlex}
                  >
                    {selectedSpace ? "Change Space" : "Add to Space"}
                  </Button>

                  {selectedSpace ? (
                    <Button
                      variant="outline"
                      haptic={false}
                      accessibilityLabel="Remove from Space"
                      onPress={() => {
                        const tx = selectedTx;
                        if (!tx || tx.kind !== "expense" || !tx.data.id) return;
                        void haptic.selection();
                        void removeExpenseFromSpace(tx.data.id);
                      }}
                      style={styles.detailActionFlex}
                    >
                      Remove
                    </Button>
                  ) : null}
                </View>
              ) : null}

              <Button
                variant="tonal"
                haptic={false}
                accessibilityLabel="Edit Transaction"
                onPress={() => {
                  const tx = selectedTx;
                  if (!tx) return;
                  void haptic.selection();
                  openEditAfterDetailClose(tx);
                }}
              >
                Edit Transaction
              </Button>

              <Input
                value={deleteReason}
                onChangeText={setDeleteReason}
                placeholder="Reason for this correction (optional)"
                accessibilityLabel="Reason for this correction"
              />

              <Button
                variant="destructive"
                haptic={false}
                accessibilityLabel="Delete Transaction"
                onPress={() => {
                  const tx = selectedTx;
                  if (!tx) return;
                  void haptic.impact();
                  void handleDelete(tx, deleteReason);
                }}
              >
                Delete Transaction
              </Button>
            </View>
          </View>
        ) : null}
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  selectionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 10,
  },
  selectionCount: {
    fontWeight: "800",
  },
  selectionActions: {
    flexDirection: "row",
    gap: 8,
  },
  summaryCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
  },
  summaryCol: {
    flex: 1,
    alignItems: "center",
    gap: 4,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  summaryDivider: {
    width: 1,
    height: 32,
  },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  dayHeaderText: {
    fontWeight: "800",
  },
  daySubtotal: {
    flexShrink: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  rowCompact: {
    paddingVertical: 8,
    gap: 10,
  },
  avatarCompact: {
    width: 32,
    height: 32,
    borderRadius: 10,
  },
  rowDetails: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  rowTitle: {
    fontWeight: "700",
  },
  rowSub: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  rowCategory: {
    fontWeight: "500",
    flexShrink: 1,
  },
  accBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    maxWidth: 140,
  },
  accBadgeText: {
    fontWeight: "600",
  },
  rowRight: {
    alignItems: "flex-end",
    flexShrink: 0,
    gap: 4,
    minWidth: 60,
  },
  cashFlow: {
    fontSize: 10,
    fontVariant: ["tabular-nums"],
  },
  tagsPreview: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  modalHeroWrap: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
  },
  modalIconBox: {
    width: 56,
    height: 56,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  detailsList: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  detailLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  detailLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  detailValue: {
    fontSize: 13,
    fontWeight: "700",
  },
  detailActionFlex: {
    flex: 1,
  },
  paginationFooter: {
    paddingVertical: 16,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  paginationFooterText: {
    fontSize: 13,
  },
  loadMoreButton: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loadMoreButtonText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
